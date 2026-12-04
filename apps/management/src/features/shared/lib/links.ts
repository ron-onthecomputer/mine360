/**
 * Notification links are written for the whole product ("/deployments/dep_ex01", "/cash/cr_…").
 * This maps them to the page in the management app that shows the same record.
 */
export function managementLink(link: string | null | undefined): string | null {
  if (!link) return null;
  const [path = "", query = ""] = link.split("?");
  const parts = path.split("/").filter(Boolean);
  const [root, id] = parts;
  switch (root) {
    case "deployments":
      return id ? `/equipment/shift-work?deployment=${encodeURIComponent(id)}` : "/equipment/shift-work";
    case "cash":
      return id ? `/cash?request=${encodeURIComponent(id)}` : "/cash";
    case "map":
      return query ? `/map?${query}` : "/map";
    case "cameras":
      if (id === "review") return "/cameras?focus=review";
      return id ? `/cameras?camera=${encodeURIComponent(id)}` : "/cameras";
    case "fuel":
      if (id === "requests") return "/fuel/requests";
      return id === "reconciliation" ? "/fuel/reconciliation" : "/fuel";
    // Field records from the supervisor app (role scope v2) live under Project control.
    case "more":
      // #10: each lands on its own list, not the top of the page.
      if (id === "problem-reports") return "/project-control#problems";
      if (id === "requests") return "/project-control#requests";
      if (id === "inspections") return "/project-control#inspections";
      if (id === "corrections") return "/project-control#corrections";
      if (id === "fuel-requests") return "/fuel/requests";
      return "/project-control";
    case "project-control":
      return "/project-control";
    case "corrections":
      return id ? `/project-control?correction=${encodeURIComponent(id)}#corrections` : "/project-control#corrections";
    case "production":
    case "people":
    case "reports":
      return `/${root}`;
    default:
      return null;
  }
}
