"""Phases of the starter procedure.

TofuPilot passes each parameter by its name: `psu` is the plug keyed `psu`
in procedure.yaml, `measurements` and `log` are injected by the framework.
Types: .tofupilot/stubs/tofupilot_phase.pyi.
"""

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from plugs.mock_power_supply import MockPowerSupply
    from tofupilot_phase import Logs, Measurements


def power_on(psu: "MockPowerSupply", log: "Logs") -> None:
    psu.output(True)
    log.info("Output enabled")


def check_output_voltage(psu: "MockPowerSupply", measurements: "Measurements") -> None:
    # Validated against the limits declared in procedure.yaml.
    measurements.output_voltage = psu.measure_voltage()


def power_off(psu: "MockPowerSupply") -> None:
    psu.output(False)
