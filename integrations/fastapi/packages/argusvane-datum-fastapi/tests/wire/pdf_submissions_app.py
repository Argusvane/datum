"""Boots I and J of the PDF wire gate (test_wire_pdf.py): the forms, submissions, authoring and PDF routers on one host.

The flood and runtime-down cases of the kit post submissions and then ask the inspect and PDF routes, so all of them are
mounted; the switches, the throttle's limits and the stale sandbox program come from the environment. The authoring and
PDF routers are mounted with `dependencies=[]`, the explicit opt-out of a privileged factory: a TEST deployment.
"""

from fastapi import FastAPI

from datum_fastapi import Datum, DatumSettings, routers

datum = Datum(config=DatumSettings().to_config())

app = FastAPI()
app.include_router(routers.forms(datum))
app.include_router(routers.submissions(datum))
app.include_router(routers.authoring(datum, dependencies=[]))
app.include_router(routers.pdf(datum, dependencies=[]))
