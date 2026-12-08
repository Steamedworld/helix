#!/usr/bin/env python3
"""Resource confinement for the isolated Helix soak (Wave VIII-R). Standard library only. Never run by anything but the soak.

Runs ONE command (and everything it starts) inside limits, and reports honestly how each limit is enforced:

  limit        mechanism                                        kind
  -----------  -----------------------------------------------  ------------------------------------------------
  CPU          taskset: all of the tree pinned to N logical     KERNEL-ENFORCED (affinity is inherited; the tree
               CPUs (default 1)                                  can never use more than N CPUs in aggregate)
  priority     nice -n 19 and ionice -c3 (idle class)           KERNEL-ENFORCED (relative priority only)
  memory       (a) systemd user scope MemoryMax=… if the        KERNEL-ENFORCED when (a) is verified by a probe
                   memory controller is delegated to the user;  SUPERVISED otherwise: the tree's summed RSS is
               (b) otherwise a watchdog sums RSS over the tree  checked every --poll seconds and the tree is killed
                   and kills it above the limit                 above the limit (overshoot bounded by one poll)
  disk         watchdog sums allocated bytes under --disk-dir   SUPERVISED (no quota without root). Also stops
                                                                 below --min-free-gb free on that filesystem
  host safety  watchdog stops the tree when MemAvailable stays  SUPERVISED
               below --stop-avail-mb for --stop-for seconds

A JS/V8 heap flag alone is NOT a limit (it ignores native and off-heap memory); it is only defence in depth.
Only the launched process group is ever signalled (it runs in its own session). No other process is touched, no system
configuration is changed, nothing needs root. Exit code: the command's, or 97 limit killed it, 98 refused to start.
"""
import argparse, json, os, shutil, signal, subprocess, sys, time

CLK = os.sysconf("SC_CLK_TCK")
PAGE = os.sysconf("SC_PAGE_SIZE")


# ----------------------------------------------------------------------------------------------- /proc helpers
def children_map():
    m = {}
    for d in os.listdir("/proc"):
        if not d.isdigit(): continue
        try:
            with open(f"/proc/{d}/stat") as f: s = f.read()
            rest = s[s.rindex(")") + 2:].split()
            m.setdefault(int(rest[1]), []).append(int(d))
        except (OSError, ValueError, IndexError):
            continue
    return m


def tree(root):
    kids, out, stack = children_map(), [], [root]
    while stack:
        p = stack.pop()
        out.append(p); stack.extend(kids.get(p, []))
    return out


def rss_bytes(pid):
    try:
        with open(f"/proc/{pid}/statm") as f: return int(f.read().split()[1]) * PAGE
    except (OSError, ValueError, IndexError):
        return 0


def cpu_seconds(pid):
    try:
        with open(f"/proc/{pid}/stat") as f: s = f.read()
        r = s[s.rindex(")") + 2:].split()
        return (int(r[11]) + int(r[12]) + int(r[13]) + int(r[14])) / CLK  # utime stime cutime cstime
    except (OSError, ValueError, IndexError):
        return 0.0


def mem_available_mb():
    try:
        with open("/proc/meminfo") as f:
            for l in f:
                if l.startswith("MemAvailable:"): return int(l.split()[1]) // 1024
    except OSError:
        pass
    return None


def dir_bytes(path):
    total = 0
    for root, dirs, files in os.walk(path, followlinks=False):
        for n in files:
            try: total += os.lstat(os.path.join(root, n)).st_blocks * 512
            except OSError: pass
    return total


# ----------------------------------------------------------------------------------------------- mechanisms
def probe_systemd_memory():
    """True only if a user scope really gets memory.max applied (verified by reading it back), never by assumption."""
    if not shutil.which("systemd-run"): return False
    try:
        r = subprocess.run(["systemd-run", "--user", "--scope", "--quiet", "-p", "MemoryMax=64M", "-p", "MemorySwapMax=0", "sh", "-c",
                            "p=$(cut -d: -f3 /proc/self/cgroup | head -1); cat /sys/fs/cgroup$p/memory.max"],
                           capture_output=True, text=True, timeout=10)
        return r.returncode == 0 and r.stdout.strip() == str(64 * 1048576)
    except Exception:
        return False


def pick_cpus(n):
    allowed = sorted(os.sched_getaffinity(0))
    if n >= len(allowed): return allowed
    return allowed[-n:]  # the highest-numbered CPUs: keeps CPU 0, where interrupts land, free


def build_command(a, cmd, use_systemd_mem):
    pre = []
    if use_systemd_mem:
        pre += ["systemd-run", "--user", "--scope", "--quiet", "-p", f"MemoryMax={a.mem_mb}M", "-p", "MemorySwapMax=0"]
    if shutil.which("taskset"): pre += ["taskset", "-c", ",".join(map(str, pick_cpus(a.cpus)))]
    pre += ["nice", "-n", "19"]
    if shutil.which("ionice"): pre += ["ionice", "-c3"]
    return pre + cmd


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--cpus", type=int, default=1); p.add_argument("--mem-mb", type=int, default=2048)
    p.add_argument("--disk-dir", required=True); p.add_argument("--disk-mb", type=int, default=3072)
    p.add_argument("--min-free-gb", type=float, default=10.0)
    p.add_argument("--stop-avail-mb", type=int, default=1536); p.add_argument("--stop-for", type=float, default=120.0)
    p.add_argument("--poll", type=float, default=1.0); p.add_argument("--log", help="append one JSON line per poll to this file")
    p.add_argument("--require-kernel-memory", action="store_true", help="refuse to start unless memory is kernel-enforced")
    p.add_argument("--max-seconds", type=float, default=0, help="stop the tree after this long (0 = until it exits)")
    p.add_argument("--allow-root", action="store_true", help="self-test in a sandbox only; the soak itself must never run as root")
    p.add_argument("cmd", nargs=argparse.REMAINDER)
    a = p.parse_args()
    cmd = a.cmd[1:] if a.cmd[:1] == ["--"] else a.cmd
    if not cmd: print("no command", file=sys.stderr); return 98
    if os.geteuid() == 0 and not a.allow_root: print("refusing to run as root", file=sys.stderr); return 98
    if not shutil.which("taskset"): print("taskset not available: CPU ceiling cannot be enforced", file=sys.stderr); return 98
    os.makedirs(a.disk_dir, exist_ok=True)

    use_sd = probe_systemd_memory()
    if a.require_kernel_memory and not use_sd: print("kernel memory limit not available here", file=sys.stderr); return 98
    mech = {"cpu": f"taskset {pick_cpus(a.cpus)} (kernel-enforced)", "priority": "nice 19 + ionice idle (kernel)",
            "memory": "systemd user scope MemoryMax (kernel-enforced, probe verified)" if use_sd else f"watchdog on summed RSS, poll {a.poll}s (SUPERVISED)",
            "disk": f"watchdog on allocated bytes in {a.disk_dir}, poll {a.poll}s (SUPERVISED)"}
    print(json.dumps({"confine": "start", "mechanisms": mech, "limits": {"cpus": a.cpus, "memMb": a.mem_mb, "diskMb": a.disk_mb}}), flush=True)

    proc = subprocess.Popen(build_command(a, cmd, use_sd), start_new_session=True)  # own session: only this group is ever signalled
    pgid = proc.pid
    log = open(a.log, "a") if a.log else None
    t0 = time.monotonic(); low_since = None; reason = None; peak_rss = 0; last_cpu = 0.0; last_t = t0
    kill_group = lambda: _kill_group(pgid)
    def stop(*_):
        nonlocal reason
        reason = reason or "signal"; kill_group()
    signal.signal(signal.SIGTERM, stop); signal.signal(signal.SIGINT, stop)

    while proc.poll() is None and reason is None:
        time.sleep(a.poll)
        pids = tree(pgid)
        rss = sum(rss_bytes(x) for x in pids); peak_rss = max(peak_rss, rss)
        cpu = sum(cpu_seconds(x) for x in pids)
        now = time.monotonic()
        used = dir_bytes(a.disk_dir) if int(now - t0) % 1 == 0 else 0
        avail = mem_available_mb()
        free_gb = shutil.disk_usage(a.disk_dir).free / 1e9
        rec = {"t": round(now - t0, 1), "procs": len(pids), "rssMb": rss // 1048576, "cpuSecTotal": round(cpu, 1),
               "cpuAvg": round((cpu - last_cpu) / max(now - last_t, 1e-6), 2), "diskMb": used // 1048576, "availMb": avail, "freeGb": round(free_gb, 1)}
        last_cpu, last_t = cpu, now
        if log: log.write(json.dumps(rec) + "\n"); log.flush()
        if not use_sd and rss > a.mem_mb * 1048576: reason = f"memory {rec['rssMb']} MB > {a.mem_mb} MB"
        elif used > a.disk_mb * 1048576: reason = f"disk {rec['diskMb']} MB > {a.disk_mb} MB"
        elif free_gb < a.min_free_gb: reason = f"free disk {free_gb:.1f} GB < {a.min_free_gb} GB"
        elif a.max_seconds and now - t0 >= a.max_seconds: reason = "max-seconds"
        if avail is not None and avail < a.stop_avail_mb:
            low_since = low_since or now
            if now - low_since >= a.stop_for: reason = f"host MemAvailable {avail} MB < {a.stop_avail_mb} MB for {a.stop_for}s"
        else:
            low_since = None
        if reason: kill_group()
    code = proc.wait()
    if use_sd and reason is None and code in (-9, 137):  # the kernel enforced MemoryMax before the watchdog saw it
        reason = "killed by SIGKILL inside the memory-limited scope (kernel MemoryMax presumed)"
    _kill_group(pgid)  # anything the command left behind in OUR group (orphans keep ports and memory); never anything outside it
    print(json.dumps({"confine": "end", "exit": code, "stoppedBecause": reason, "peakRssMb": peak_rss // 1048576, "seconds": round(time.monotonic() - t0, 1)}), flush=True)
    return 97 if reason and reason not in ("max-seconds",) else (code if code >= 0 else 128 - code)


def _kill_group(pgid):
    """Signal only the group this tool created (never anything else)."""
    for sig in (signal.SIGTERM, signal.SIGKILL):
        try: os.killpg(pgid, sig)
        except ProcessLookupError: return
        time.sleep(0.5 if sig == signal.SIGTERM else 0)


if __name__ == "__main__":
    sys.exit(main())
