import { expect, test } from "vitest";
import { reviewChoiceOf, toggledReviewChoice } from "./review-choice";

test("a escolha da conversa vem das duas flags: Guardada vence, ausente vale Revisada, e so a conversa tem escolha", () => {
  expect(reviewChoiceOf({ kind: "chat" })).toBe("reviewed");
  expect(reviewChoiceOf({ kind: "chat", skipReview: true, bookmarked: false })).toBe("reviewed");
  expect(reviewChoiceOf({ kind: "chat", skipReview: false })).toBe("to_review");
  expect(reviewChoiceOf({ kind: "chat", skipReview: false, bookmarked: true })).toBe("bookmarked");
  expect(reviewChoiceOf({ kind: "chat", skipReview: true, bookmarked: true })).toBe("bookmarked");
  expect(reviewChoiceOf({ kind: "request", skipReview: true })).toBeUndefined();
});

test("tocar no icone ligado desliga os dois; tocar no desligado liga so ele", () => {
  expect(toggledReviewChoice("reviewed", "reviewed")).toBe("to_review");
  expect(toggledReviewChoice("reviewed", "bookmarked")).toBe("bookmarked");
  expect(toggledReviewChoice("bookmarked", "reviewed")).toBe("reviewed");
  expect(toggledReviewChoice("bookmarked", "bookmarked")).toBe("to_review");
  expect(toggledReviewChoice("to_review", "reviewed")).toBe("reviewed");
  expect(toggledReviewChoice("to_review", "bookmarked")).toBe("bookmarked");
});
