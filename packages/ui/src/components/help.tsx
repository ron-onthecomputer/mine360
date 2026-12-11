import { PageHeader } from "./feedback";

interface RoleDuty {
  role: string;
  app: string;
  duties: string[];
}

const ROLES: RoleDuty[] = [
  {
    role: "Site manager",
    app: "Management",
    duties: [
      "Plans the day: ore day plan, fuel plan, shift targets and the weekly requirements (budget lines).",
      "Runs the shift: attendance and clock-in, crew and tasks, checklists, inspections, releases machines and closes the shift.",
      "Records output, plant runs, problems and delays; supports or decides crew requests.",
      "Records fuel issues where the site allows it; confirms deliveries received.",
    ],
  },
  {
    role: "Executive",
    app: "Executive",
    duties: [
      "Watches performance, spending and problems by day, week or month.",
      "Approves budget lines, cash beyond the budget and fuel beyond the plan.",
      "Inspects operational detail without routine editing controls.",
    ],
  },
  {
    role: "Fuel Controller",
    app: "Management",
    duties: ["Keeps the tanks and the diesel ledger; issues fuel to machines and records counts.", "Sends problem reports and delay notes, which work offline."],
  },
  {
    role: "Cashier",
    app: "Management",
    duties: ["Releases approved cash, verifies receipts and records change returned.", "Sees the weekly budget the cash is released against."],
  },
  {
    role: "Employee",
    app: "Employee",
    duties: ["Sees today's assignment, tasks and checklists; confirms the assignment.", "Reports problems and uses the Safety stop; requests food, PPE, tools or help."],
  },
  {
    role: "Gate guard",
    app: "Employee (Trip counter)",
    duties: ["Counts tipper trips per pile at the gate; each tap is time-stamped and works offline."],
  },
];

const RULES = [
  "Nobody decides their own request: another person must approve it.",
  "Corrections never edit a record in place: they create a correction request with its history.",
  "The server checks every permission. A hidden button is a convenience, not the protection.",
  "Estimates, camera figures, manual entries and measurements are always labelled and never merged.",
];

/** Help › Roles and duties (ADD-84/85): who does what at Riverbed, and the rules everyone works by. */
export function RolesAndDutiesHelp() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Roles and duties" description="Who does what at Riverbed in Mine360, and the rules everyone works by." />
      <ul className="grid gap-3 md:grid-cols-2">
        {ROLES.map((r) => (
          <li key={r.role} className="flex flex-col gap-2 border bg-card p-4">
            <h2 className="font-semibold">
              {r.role} <span className="text-sm font-normal text-muted-foreground">· {r.app} app</span>
            </h2>
            <ul className="list-disc pl-5 text-sm">
              {r.duties.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      <section aria-labelledby="rules-title" className="flex flex-col gap-2">
        <h2 id="rules-title" className="text-lg font-medium">
          Rules for everyone
        </h2>
        <ul className="list-disc pl-5 text-sm">
          {RULES.map((rule) => (
            <li key={rule}>{rule}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}
