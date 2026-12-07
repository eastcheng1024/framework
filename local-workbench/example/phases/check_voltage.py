def check_voltage(measurements, supply, log):
    log.info("Reading simulated supply")
    measurements.supply = supply.voltage()
