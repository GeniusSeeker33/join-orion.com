import RecruitmentLandingPage from "./components/recruitment/RecruitmentLandingPage";
import { warehouseManager } from "./components/recruitment/warehouseManager";

export default function WarehouseManagerPage() {
  return <RecruitmentLandingPage config={warehouseManager} visitorPage="warehouse_manager" />;
}
