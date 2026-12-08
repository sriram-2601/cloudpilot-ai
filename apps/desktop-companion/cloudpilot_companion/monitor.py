"""System resource monitoring using psutil."""

from __future__ import annotations

import psutil


def collect_system_metrics() -> dict[str, float]:
    vm = psutil.virtual_memory()
    cpu = psutil.cpu_percent(interval=None)
    return {
        "cpuPercent": round(float(cpu), 2),
        "memoryPercent": round(float(vm.percent), 2),
        "memoryUsedMb": round(float(vm.used) / (1024 * 1024), 1),
        "memoryTotalMb": round(float(vm.total) / (1024 * 1024), 1),
    }
