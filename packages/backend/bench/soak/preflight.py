#!/usr/bin/env python3
"""READ-ONLY soak preflight. Changes nothing, signals nothing, starts nothing but a 1-second systemd probe scope (if present).
Prints one JSON report and exits 0 (READY) or 1 (BLOCKED). Run on the workstation before the owner decides on a start window.
Usage: python3 -I preflight.py --data-dir DIR [--min-avail-mb 4096] [--min-free-gb 10]"""
import argparse, json, os, shutil, socket, subprocess, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import confine

p = argparse.ArgumentParser(); p.add_argument("--data-dir", required=True)
p.add_argument("--min-avail-mb", type=int, default=4096); p.add_argument("--min-free-gb", type=float, default=10.0)
p.add_argument("--ports", default="18480,18089"); a = p.parse_args()

def port_free(n):
    s = socket.socket(); s.settimeout(1)
    try: s.bind(("127.0.0.1", n)); return True
    except OSError: return False
    finally: s.close()

anchor = a.data_dir
while not os.path.exists(anchor): anchor = os.path.dirname(anchor) or "/"
free_gb = shutil.disk_usage(anchor).free / 1e9
avail = confine.mem_available_mb()
load = os.getloadavg()
tools = {t: bool(shutil.which(t)) for t in ("taskset", "nice", "ionice", "python3", "node")}
kernel_mem = confine.probe_systemd_memory()
cpu_flags = ""
try: cpu_flags = next(l for l in open("/proc/cpuinfo") if l.startswith("flags"))
except Exception: pass
swap = {}
try:
    for l in open("/proc/vmstat"):
        if l.startswith(("pswpin", "pswpout")): swap[l.split()[0]] = int(l.split()[1])
except OSError: pass

checks = {
    "not root": os.geteuid() != 0,
    "taskset present (CPU ceiling is kernel-enforced)": tools["taskset"],
    "nice and ionice present": tools["nice"] and tools["ionice"],
    f"MemAvailable >= {a.min_avail_mb} MB (now {avail})": avail is not None and avail >= a.min_avail_mb,
    f"free disk >= {a.min_free_gb} GB (now {free_gb:.1f})": free_gb >= a.min_free_gb,
    "python3 and node present": tools["python3"] and tools["node"],
}
for n in a.ports.split(","): checks[f"loopback port {n} free"] = port_free(int(n))
blocked = [k for k, v in checks.items() if not v]
report = {"ready": not blocked, "blocking": blocked, "checks": checks,
          "memoryLimitMechanism": "kernel (systemd user scope, probe verified)" if kernel_mem else "supervised (watchdog on summed RSS; overshoot bounded by one poll)",
          "info": {"logicalCpus": os.cpu_count(), "load1_5_15": list(load), "avx512": "avx512" in cpu_flags, "avx2": "avx2" in cpu_flags, "swapCounters": swap,
                   "note": "Load is informational: the soak does not require a quiet machine, it runs at nice 19 inside its own limits."}}
print(json.dumps(report, indent=2)); sys.exit(0 if report["ready"] else 1)
