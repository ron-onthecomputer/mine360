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
    // ADD-37: the deployment page (timeline, figures, actions by permission) is in this app now.
    case "deployments":
      return id ? `/deployments/${encodeURIComponent(id)}` : "/deployments";
    case "shift":
      return `/${parts.join("/")}`;
    case "attendance":
    case "crew":
      return `/shift/${root}`;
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
    // Old Supervisor-app links (role scope v2): the field records now live under Shift (ADD-37).
    case "more":
      // #10: each lands on its own list, not the top of the page.
      if (id === "problem-reports") return "/shift/problem-reports";
      if (id === "requests") return "/shift/requests";
      if (id === "inspections") return "/shift/inspections";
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
