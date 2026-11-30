#!/usr/bin/env bash
# Read-only fact collector for physical qualification. Prints non-secret host facts only.
# It installs nothing and changes no GPU or system configuration.
set -u
echo "# Helix physical qualification: host facts ($(date -u +%FT%TZ))"
echo; echo "## OS"; uname -srm
echo; echo "## ffmpeg"; (ffmpeg -hide_banner -version 2>/dev/null | head -1) || echo "ffmpeg: not found"
echo; echo "## ffmpeg tone-map / overlay filters"; (ffmpeg -hide_banner -filters 2>/dev/null | grep -E " (zscale|tonemap|tonemap_vaapi|tonemap_opencl|overlay) " ) || echo "none listed"
echo; echo "## hardware encoders compiled in"; (ffmpeg -hide_banner -encoders 2>/dev/null | grep -E "h264_(vaapi|qsv|nvenc|amf)") || echo "none"
echo; echo "## render devices"; ls -l /dev/dri 2>/dev/null || echo "no /dev/dri"; ls /dev/nvidia* 2>/dev/null || echo "no /dev/nvidia*"
echo; echo "## CPU / memory"; (nproc; free -h | head -2) 2>/dev/null || true
echo; echo "## Helix capability report (paste from Settings > Playback, or GET /api/v1/admin/playback/capabilities)"
echo "(not fetched automatically: it needs an admin session)"
