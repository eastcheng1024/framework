"""Local-only mock inputs for the shared sequence authoring tests."""


def shared_sequence(root, with_dependency=False):
    source = root / "nested" / "inner"
    source.mkdir(parents=True)
    procedure = root / "procedure.yaml"
    procedure.write_text(
        "name: Shared sequence test\nunit:\n  auto_identify: true\n"
        "  serial_number:\n    default_value: MOCK-42\n"
        "  part_number:\n    default_value: MOCK-PCB\n"
        "main:\n  - key: alpha\n    uses: nested/outer.yaml\n"
        "  - key: beta\n    uses: nested/outer.yaml\n",
        encoding="utf-8",
    )
    outer = root / "nested" / "outer.yaml"
    outer.write_text("name: Shared outer\nmain:\n  - key: inside\n    uses: inner/steps.yaml\n", encoding="utf-8")
    leaf = source / "steps.yaml"
    leaf.write_text(
        "# Keep this comment\nname: Shared inner\nmain:\n"
        "  - name: Meter read\n"
        + ("" if with_dependency else "    key: read\n")
        + "    python: bench:read\n"
        + ("  - name: After read\n    depends_on: [meter_read]\n    python: bench:read\n" if with_dependency else ""),
        encoding="utf-8",
    )
    (source / "bench.py").write_text("def read(log):\n    log.info('NESTED BENCH READ')\n", encoding="utf-8")
    return procedure, outer, leaf
