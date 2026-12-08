import rawLicensesDocument from "./licenses.generated.json";
import { parseLicensesDocument } from "./types";
import type { LicensesDocument } from "./types";

export const LICENSES_DOCUMENT: LicensesDocument =
  parseLicensesDocument(rawLicensesDocument);
