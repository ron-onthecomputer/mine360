import { PageHeader, panelClass, RoadmapBadge } from "@mine360/ui";
import { BellRingIcon, CpuIcon, FuelIcon, MessageCircleIcon, MessageSquareIcon, SatelliteIcon, SmartphoneIcon, type LucideIcon } from "lucide-react";

interface RoadmapItem {
  feature: string;
  icon: LucideIcon;
  today: string;
  planned: string;
}

/** INV-25: what is not built is labelled. None of these has a working control in the MVP. */
const ITEMS: RoadmapItem[] = [
  { feature: "SMS alerts", icon: MessageSquareIcon, today: "Alerts appear in the apps' notification bell only.", planned: "Critical alerts by SMS to the Project Manager and owners." },
  { feature: "WhatsApp alerts", icon: MessageCircleIcon, today: "Not sent.", planned: "Alert summaries to a site WhatsApp group." },
  { feature: "Push notifications", icon: BellRingIcon, today: "Not sent; the apps show alerts when open.", planned: "Phone push notifications from the installed apps." },
  { feature: "Hardware GPS trackers", icon: SatelliteIcon, today: "Machine positions come from the route simulator (labelled Simulated).", planned: "Tracker units fitted to each machine, reporting about every 5 s." },
  { feature: "Fuel sensors", icon: FuelIcon, today: "The Sensor column in fuel reconciliation shows “No sensor fitted”.", planned: "Tank-level sensors feeding the Sensor column." },
  { feature: "Camera scoop-count model", icon: CpuIcon, today: "The camera feed is simulated – pilot pending.", planned: "A computer-vision model counting bucket cycles at the dig face. It never counts gold." },
  { feature: "Native apps", icon: SmartphoneIcon, today: "The employee and supervisor apps are installable web apps (PWA).", planned: "Android apps for longer offline use and background location." },
];

/** What is planned but not built, each with a Roadmap badge. */
export function RoadmapPage() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Roadmap" description="Planned features that are not part of this version." />
      <ul aria-label="Roadmap features" className="grid gap-3 md:grid-cols-2">
        {ITEMS.map((item) => (
          <li key={item.feature}>
            <section aria-label={item.feature} className={panelClass("dashed", "flex h-full flex-col gap-2")}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-base font-medium">
                  <item.icon aria-hidden="true" className="size-5" />
                  {item.feature}
                </h2>
                <RoadmapBadge feature={item.feature} />
              </div>
              <p className="text-sm">
                <span className="font-semibold">Today: </span>
                {item.today}
              </p>
              <p className="text-sm text-muted-foreground">
                <span className="font-semibold text-foreground">Planned: </span>
                {item.planned}
              </p>
            </section>
          </li>
        ))}
      </ul>
    </div>
  );
}
