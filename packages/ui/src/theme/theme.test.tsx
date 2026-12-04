import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { THEME_STORAGE_KEY } from "./theme-context";
import { ThemeProvider } from "./theme-provider";
import { ThemeToggle } from "./theme-toggle";

function renderToggle(defaultTheme?: "light" | "dark" | "system") {
  return render(
    <ThemeProvider defaultTheme={defaultTheme}>
      <ThemeToggle />
    </ThemeProvider>,
  );
}

describe("ThemeProvider + ThemeToggle", () => {
  it("defaults to the light theme for sunlight readability", () => {
    renderToggle();
    expect(document.documentElement).not.toHaveClass("dark");
    expect(screen.getByRole("button", { name: /theme: light/i })).toBeInTheDocument();
  });

  it("restores a stored preference", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "dark");
    renderToggle();
    expect(document.documentElement).toHaveClass("dark");
  });

  it("switches to dark and remembers the choice", async () => {
    const user = userEvent.setup();
    renderToggle();

    await user.click(screen.getByRole("button", { name: /change theme/i }));
    await user.click(await screen.findByRole("menuitemradio", { name: /dark/i }));

    expect(document.documentElement).toHaveClass("dark");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(screen.getByRole("button", { name: /theme: dark/i })).toBeInTheDocument();
  });

  it("follows the operating system when set to system", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "system");
    renderToggle();
    // The jsdom matchMedia stub reports a light system preference.
    expect(document.documentElement).not.toHaveClass("dark");
    expect(screen.getByRole("button", { name: /theme: system/i })).toBeInTheDocument();
  });
});
