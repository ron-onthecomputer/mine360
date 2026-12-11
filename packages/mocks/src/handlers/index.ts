import type { HttpHandler } from "msw/http";
import type { Router } from "../route";
import { authHandlers } from "./auth";
import { budgetHandlers } from "./budget";
import { planningHandlers } from "./planning";
import { stockpileHandlers } from "./stockpiles";
import { washPlantHandlers } from "./wash-plant";
import { hireHandlers } from "./hire";
import { kitchenHandlers } from "./kitchen";
import { payrollHandlers } from "./payroll";
import { weatherHandlers } from "./weather";
import { executiveHandlers } from "./executive";
import { cashHandlers } from "./cash";
import { cashBookHandlers } from "./cash-book";
import { cashFollowupHandlers } from "./cash-followups";
import { correctionHandlers } from "./corrections";
import { crewHandlers } from "./crew";
import { financeHandlers } from "./finance";
import { deploymentHandlers } from "./deployments";
import { equipmentHandlers } from "./equipment";
import { fuelHandlers } from "./fuel";
import { miscHandlers } from "./misc";
import { operationsHandlers } from "./operations";
import { platformHandlers } from "./platform";
import { productionHandlers } from "./production";
import { shiftHandlers } from "./shifts";
import { siteHandlers } from "./site";
import { teamHandlers } from "./team";

/** Every endpoint in docs/api-contract.md, then a 404 fallback for anything else under the API base. */
export function allHandlers(r: Router): HttpHandler[] {
  return [
    ...authHandlers(r),
    ...equipmentHandlers(r),
    ...shiftHandlers(r),
    ...deploymentHandlers(r),
    ...siteHandlers(r),
    ...fuelHandlers(r),
    ...cashHandlers(r),
    ...cashFollowupHandlers(r),
    ...cashBookHandlers(r),
    ...budgetHandlers(r),
    ...planningHandlers(r),
    ...stockpileHandlers(r),
    ...washPlantHandlers(r),
    ...hireHandlers(r),
    ...kitchenHandlers(r),
    ...payrollHandlers(r),
    ...weatherHandlers(r),
    ...productionHandlers(r),
    ...correctionHandlers(r),
    ...operationsHandlers(r),
    ...miscHandlers(r),
    ...platformHandlers(r),
    ...teamHandlers(r),
    ...crewHandlers(r),
    ...financeHandlers(r),
    ...executiveHandlers(r),
    r.fallback(),
  ];
}
