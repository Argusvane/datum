"""What one start of a `Datum` built: the services `stop()` closes, the capabilities that were on."""

from contextlib import ExitStack
from dataclasses import dataclass
from typing import TYPE_CHECKING

from datum_core._datum.tsa import Timestamps
from datum_core.bindings import HostBindings
from datum_core.builder import BuilderService
from datum_core.forms import DataSourceService, DefinitionService, FormDefinitionRepository, TranslationService
from datum_core.http.assets import AssetCatalog
from datum_core.submissions import SubmissionService
from datum_sandbox.checks import DatumConfigurationError

if TYPE_CHECKING:
    from datum_core.pdf.service import PdfService


@dataclass(frozen=True, slots=True)
class Running:
    """The services one start built; `stop()` closes `resources` before the runtime."""

    resources: ExitStack
    repository: FormDefinitionRepository
    definitions: DefinitionService
    translations: TranslationService
    data_sources: DataSourceService
    submissions: SubmissionService
    asset_catalog: AssetCatalog | None
    builder: BuilderService | DatumConfigurationError  # the error when the UI manifest cannot be read (builder off)
    timestamps: Timestamps | None = None  # None while datum.tsa.enabled is off
    pdf: "PdfService | None" = None  # None while datum.pdf.enabled is off
    bindings: HostBindings | None = None  # which binding each form route is drawn by (datum.bindings)
