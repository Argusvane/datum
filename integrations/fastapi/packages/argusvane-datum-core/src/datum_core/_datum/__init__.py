"""The collaborators of `datum_core.datum.Datum`, one module per capability it composes.

`Datum` keeps the construction, the lifecycle and the public accessors; what each capability adds to a start (its
checks, its services, its health and `info` words) lives here. Each module reads its owner through a narrow
`Protocol` of the public seams it needs, and the lifecycle state (the phase, the running services) is passed in as
values: nothing here imports `datum_core.datum` (the layers contract keeps `_datum` below it).
"""
