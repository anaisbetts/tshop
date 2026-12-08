import "../src/licenses-ui/licenses.css";
import { LicensesPageView } from "../src/licenses-ui/LicensesPageView";
import { LICENSES_DOCUMENT } from "../src/licenses/data";

export default function LicensesPage() {
  return <LicensesPageView document={LICENSES_DOCUMENT} />;
}
