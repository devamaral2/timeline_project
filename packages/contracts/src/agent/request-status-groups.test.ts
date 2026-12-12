import { describe, expect, test } from "vitest";
import {
  FINAL_REQUEST_STATUSES,
  IN_PROGRESS_REQUEST_STATUSES,
  OPEN_REQUEST_STATUSES,
  SUCCESS_REQUEST_STATUSES,
  isCancelledRequestStatus,
  isFinalRequestStatus,
  isInProgressRequestStatus,
  isInterruptedRequestStatus,
  isOpenRequestStatus,
  isSuccessRequestStatus,
} from "./request-status-groups";
import type { RequestStatus } from "./request.dto";

const STATUSES: readonly RequestStatus[] = ["queued", "running", "waiting", "completed", "failed", "cancelled", "interrupted"];

describe("grupos de status do pedido", () => {
  test("os grupos, escritos por extenso", () => {
    expect([...OPEN_REQUEST_STATUSES]).toEqual(["queued", "running", "waiting"]);
    expect([...IN_PROGRESS_REQUEST_STATUSES]).toEqual(["queued", "running"]);
    expect([...FINAL_REQUEST_STATUSES]).toEqual(["completed", "interrupted", "failed", "cancelled"]);
    expect([...SUCCESS_REQUEST_STATUSES]).toEqual(["completed"]);
  });

  test("todo status esta aberto ou final, nunca os dois", () => {
    for (const status of STATUSES) expect(isOpenRequestStatus(status)).toBe(!isFinalRequestStatus(status));
  });

  test("em andamento e aberto; sucesso, interrompido e cancelado sao finais", () => {
    for (const status of STATUSES) {
      if (isInProgressRequestStatus(status)) expect(isOpenRequestStatus(status)).toBe(true);
      if (isSuccessRequestStatus(status) || isInterruptedRequestStatus(status) || isCancelledRequestStatus(status)) {
        expect(isFinalRequestStatus(status)).toBe(true);
      }
    }
    expect(isInterruptedRequestStatus("interrupted")).toBe(true);
    expect(isCancelledRequestStatus("cancelled")).toBe(true);
    expect(isSuccessRequestStatus("completed")).toBe(true);
    expect(isInProgressRequestStatus("waiting")).toBe(false);
  });
});
