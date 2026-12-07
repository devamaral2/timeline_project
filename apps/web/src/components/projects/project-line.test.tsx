import { render, screen } from "@testing-library/react";
import { hueForTag, PERSONAL_PROJECT_GLYPH_ID, projectGlyphId } from "@repo/theme";
import { expect, test } from "vitest";
import { projectFixture } from "@/test/project-fixture";
import { ProjectLine, ProjectMark } from "./project-line";

const personal = projectFixture("p1", "diario", true);
const named = projectFixture("p2", "timeline_project");

test("the project line shows the mark with the deterministic glyph and the name of the project", () => {
  const { container } = render(<ProjectLine project={named} />);

  expect(screen.getByText("timeline_project")).toBeInTheDocument();
  const mark = container.querySelector<HTMLElement>("[data-project-mark]");
  expect(mark).toHaveAttribute("data-project-glyph", projectGlyphId(named));
  expect(mark).toHaveAttribute("data-neutral", "false");
  expect(mark).toHaveTextContent("");
  expect(mark?.querySelectorAll("svg path").length).toBeGreaterThan(0);
});

test("the line also shows the personal project, with its neutral wave glyph", () => {
  const { container } = render(<ProjectLine project={personal} />);

  expect(screen.getByText("diario")).toBeInTheDocument();
  const mark = container.querySelector<HTMLElement>("[data-project-mark]");
  expect(mark).toHaveAttribute("data-personal", "true");
  expect(mark).toHaveAttribute("data-neutral", "true");
  expect(mark).toHaveAttribute("data-project-glyph", PERSONAL_PROJECT_GLYPH_ID);
  expect(mark?.querySelectorAll("svg path").length).toBeGreaterThan(0);
});

test("the color of a project comes from its name through the tag hue function, and the same name gets the same color", () => {
  const { container, rerender } = render(<ProjectMark project={named} />);
  const first = container.querySelector<HTMLElement>("[data-project-mark]");
  expect(first?.style.getPropertyValue("--project-hue")).toBe(String(hueForTag("timeline_project")));

  rerender(<ProjectMark project={{ ...named, id: "outro-id" }} />);
  expect(container.querySelector<HTMLElement>("[data-project-mark]")?.style.getPropertyValue("--project-hue")).toBe(
    String(hueForTag("timeline_project")),
  );
});

test("the default project is neutral: it has no hue of its own", () => {
  const { container } = render(<ProjectMark project={personal} />);
  const mark = container.querySelector<HTMLElement>("[data-project-mark]");

  expect(mark).toHaveAttribute("data-personal", "true");
  expect(mark).toHaveAttribute("data-neutral", "true");
  expect(mark).toHaveAttribute("data-project-glyph", PERSONAL_PROJECT_GLYPH_ID);
  expect(mark?.style.getPropertyValue("--project-hue")).toBe("");
});

test("custom glyph and color overrides change the rendered mark, including neutral on named and chromatic on diario", () => {
  const { container, rerender } = render(
    <ProjectMark project={{ ...named, glyph: "knot", color: "neutral" }} />,
  );
  let mark = container.querySelector<HTMLElement>("[data-project-mark]");
  expect(mark).toHaveAttribute("data-project-glyph", "knot");
  expect(mark).toHaveAttribute("data-neutral", "true");
  expect(mark?.style.getPropertyValue("--project-hue")).toBe("");

  rerender(<ProjectMark project={{ ...personal, glyph: "sun", color: "teal" }} />);
  mark = container.querySelector<HTMLElement>("[data-project-mark]");
  expect(mark).toHaveAttribute("data-project-glyph", "sun");
  expect(mark).toHaveAttribute("data-neutral", "false");
  expect(mark?.style.getPropertyValue("--project-hue")).toBe("185");
});

test("the mark beside the name is decorative, and a lone mark takes the project name as its accessible name", () => {
  const { container, rerender } = render(<ProjectLine project={named} />);
  expect(container.querySelector("[data-project-mark]")).toHaveAttribute("aria-hidden", "true");

  rerender(<ProjectMark project={named} labelled />);
  const mark = screen.getByRole("img", { name: "timeline_project" });
  expect(mark).toHaveAttribute("data-project-glyph", projectGlyphId(named));
  expect(mark.querySelectorAll("svg path").length).toBeGreaterThan(0);
});
