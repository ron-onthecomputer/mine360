// @vitest-environment node
// Multipart bodies are checked in Node (native FormData/File): jsdom's FormData cannot be read
// back by the MSW XHR interceptor. Browsers send the same FormData natively.
import { cashRequest } from "@mine360/schemas/testing";
import { HttpResponse, http } from "msw/http";
import { describe, expect, it } from "vitest";
import { uploadReceipt } from "./endpoints/cash";
import { server, url } from "./test/server";

describe("uploadReceipt", () => {
  it("uploads receipts as multipart with amount and currency", async () => {
    let fields: Record<string, string> = {};
    let fileName = "";
    server.use(
      http.post(url("/cash-requests/cash_1/receipts"), async ({ request }) => {
        const form = await request.formData();
        fields = { amount: String(form.get("amount")), currency: String(form.get("currency")) };
        fileName = (form.get("file") as File).name;
        return HttpResponse.json(cashRequest.receipts[0]);
      }),
    );
    const file = new File(["receipt"], "receipt.jpg", { type: "image/jpeg" });
    await uploadReceipt("cash_1", { file, amount: { amount: "180.00", currency: "USD" } });
    expect(fields).toEqual({ amount: "180.00", currency: "USD" });
    expect(fileName).toBe("receipt.jpg");
  });

});
