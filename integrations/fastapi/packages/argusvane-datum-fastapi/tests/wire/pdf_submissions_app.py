"""Boots I and J of the PDF wire gate (test_wire_pdf.py): the forms, submissions and PDF routers on one host.

The flood and runtime-down cases of the kit post submissions first and then ask the PDF routes, so both routers are
mounted; the switches, the throttle's limits and the stale sandbox program come from the environment. The PDF router is
mounted with `dependencies=[]`, the explicit opt-out of its privileged factory: a TEST deployment.
"""

from fastapi import FastAPI

from datum_fastapi import Datum, DatumSettings, routers

datum = Datum(config=DatumSettings().to_config())

app = FastAPI()
app.include_router(routers.forms(datum))
app.include_router(routers.submissions(datum))
app.include_router(routers.pdf(datum, dependencies=[]))
