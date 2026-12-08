"""A simulated bench power supply.

A plug is a plain Python class: `with:` in procedure.yaml is passed to its
constructor, and `close()` runs when the procedure ends. A real driver
keeps the same methods and talks to the instrument instead.
"""

import random


class MockPowerSupply:
    def __init__(self, voltage: float = 5.0):
        self.voltage = voltage
        self.enabled = False

    def output(self, enabled: bool) -> None:
        self.enabled = enabled

    def measure_voltage(self) -> float:
        if not self.enabled:
            return 0.0
        return round(self.voltage + random.uniform(-0.05, 0.05), 3)

    def close(self) -> None:
        self.enabled = False
