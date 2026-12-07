#!/usr/bin/env python3
"""Proves, with synthetic children and SMALL limits, that confine.py's limits actually hold. Not the soak: about a minute, only
processes this script starts, only temp directories. Prints one PASS/FAIL line per check; exits non-zero on any FAIL.
Run: python3 -I selftest.py      (in a root sandbox add --allow-root; on the workstation never run as root)"""
import json, os, subprocess, sys, tempfile, time, shutil

HERE = os.path.dirname(os.path.abspath(__file__))
CONFINE = os.path.join(HERE, "confine.py")
ROOT = ["--allow-root"] if "--allow-root" in sys.argv else []
results = []


def check(name, ok, detail=""):
    results.append(bool(ok)); print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail else ""), flush=True)


def confine(extra, child_code, env=None, timeout=90):
    d = tempfile.mkdtemp(prefix="soak-selftest-")
    log = os.path.join(d, "log.jsonl")
    cmd = [sys.executable, CONFINE, *ROOT, "--disk-dir", os.path.join(d, "data"), "--log", log, "--poll", "0.5", "--min-free-gb", "0.1", "--stop-avail-mb", "1", *extra,
           "--", sys.executable, "-I", "-c", child_code]
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, env={**os.environ, **(env or {}), "SOAK_DATA": os.path.join(d, "data")})
    lines = [json.loads(l) for l in r.stdout.splitlines() if l.startswith("{")]
    end = next((l for l in lines if l.get("confine") == "end"), {})
    start = next((l for l in lines if l.get("confine") == "start"), {})
    recs = [json.loads(l) for l in open(log)] if os.path.exists(log) else []
    return r, start, end, recs, d


bystander = subprocess.Popen([sys.executable, "-I", "-c", "import time; time.sleep(180)"])

# 1. CPU: four busy processes confined to one CPU use at most about one CPU in aggregate
busy = "import multiprocessing as m,time\ndef f():\n  t=time.time()\n  while time.time()-t<7: pass\nps=[m.Process(target=f) for _ in range(4)]\n[p.start() for p in ps]\n[p.join() for p in ps]"
r, st, en, recs, d = confine(["--cpus", "1", "--max-seconds", "40"], busy)
cpu = max((x["cpuSecTotal"] for x in recs), default=0); wall = max(en.get("seconds", 1), 1)
check("CPU: 4 busy processes stay within ~1 CPU in aggregate", recs and cpu / wall <= 1.15 and cpu > 3, f"{cpu:.1f} cpu-s over {wall:.1f} s = {cpu / wall:.2f} CPU; {st.get('mechanisms', {}).get('cpu')}")
shutil.rmtree(d, ignore_errors=True)

# 2. priority: nice 19 and idle I/O class on the child
prio = "import os,subprocess;print('NICE',os.getpriority(os.PRIO_PROCESS,0));print('IONICE',subprocess.run(['ionice','-p',str(os.getpid())],capture_output=True,text=True).stdout.strip())"
r, st, en, recs, d = confine(["--max-seconds", "20"], prio)
check("priority: nice 19 and idle I/O class", "NICE 19" in r.stdout and "idle" in r.stdout.lower(), r.stdout.replace("\n", " | ")[-110:])
shutil.rmtree(d, ignore_errors=True)

# 3. memory: allocating up to 600 MB under a 150 MB limit is stopped, with bounded overshoot
ball = "import time\nb=[]\nfor i in range(60):\n  b.append(bytearray(b'\\x01')*(10*1048576)); time.sleep(0.1)\ntime.sleep(5)"
r, st, en, recs, d = confine(["--mem-mb", "150", "--max-seconds", "40"], ball)
peak = en.get("peakRssMb", 0); memmech = st.get("mechanisms", {}).get("memory", "")
check("memory: allocation beyond the limit is stopped", r.returncode == 97, f"exit {r.returncode}, peak {peak} MB; {memmech}")
check("memory: overshoot bounded (one poll of allocation when supervised)", 0 < peak <= 150 + 100, f"peak {peak} MB vs limit 150 MB")
shutil.rmtree(d, ignore_errors=True)

# 4. disk: writing past the limit inside --disk-dir is stopped
dsk = "import os,time\nd=os.path.join(os.environ['SOAK_DATA'],'w'); os.makedirs(d,exist_ok=True)\nfor i in range(300):\n  open(os.path.join(d,'f%d'%i),'wb').write(b'\\x01'*1048576); time.sleep(0.05)\ntime.sleep(3)"
r, st, en, recs, d = confine(["--disk-mb", "20", "--max-seconds", "60"], dsk)
w = os.path.join(d, "data", "w")
written = (sum(os.path.getsize(os.path.join(w, f)) for f in os.listdir(w)) // 1048576) if os.path.isdir(w) else -1
check("disk: writing past the limit is stopped", r.returncode == 97 and 0 < written < 20 + 40, f"exit {r.returncode}, {written} MB written vs limit 20 MB")
shutil.rmtree(d, ignore_errors=True)

# 5. a normal command is not disturbed (exit code passes through) and a quiet child leaves the limits unused
r, st, en, recs, d = confine(["--max-seconds", "20"], "import sys; sys.exit(3)")
check("pass-through: a well-behaved command keeps its own exit code", r.returncode == 3, f"exit {r.returncode}")
shutil.rmtree(d, ignore_errors=True)

# 6. isolation: the unrelated process was never signalled
time.sleep(0.2)
check("isolation: an unrelated process was never touched", bystander.poll() is None)
bystander.terminate(); bystander.wait()

print(f"{results.count(True)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
