import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MovedPage } from "./moved-page";

describe("retired Supervisor app (ADD-37)", () => {
  it("sends people to Management at the same page", () => {
    window.history.replaceState(null, "", "/more/requests?id=srq_1");
    render(<MovedPage />);
    expect(screen.getByRole("heading", { level: 1, name: "The Supervisor app has moved" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open Mine360 Management/ })).toHaveAttribute("href", "http://localhost:5173/more/requests?id=srq_1");
  });
});
