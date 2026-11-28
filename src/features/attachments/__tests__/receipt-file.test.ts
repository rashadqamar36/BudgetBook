import { describe, expect, it } from "vitest";
import { checkReceipt, receiptPath, receiptType } from "../receipt-file";

describe("receipts", () => {
  it("accepts photos and PDFs up to 10 MB, five per transaction", () => {
    expect(checkReceipt({ type: "image/jpeg", size: 2_000_000 })).toBeNull();
    expect(checkReceipt({ type: "application/pdf", size: 10 * 1024 * 1024 })).toBeNull();
    expect(checkReceipt({ type: "image/gif", size: 10 })).toMatch(/photo/);
    expect(checkReceipt({ type: "image/png", size: 10 * 1024 * 1024 + 1 })).toMatch(/10 MB/);
    expect(checkReceipt({ type: "image/png", size: 0 })).toMatch(/empty/);
    expect(checkReceipt({ type: "image/png", size: 10 }, 5)).toMatch(/Up to 5/);
  });

  it("names iPhone HEIC files consistently, even when the browser leaves the type empty", () => {
    expect(receiptType({ type: "image/heif" })).toBe("image/heic");
    expect(receiptType({ type: "", name: "IMG_0001.HEIC" })).toBe("image/heic");
    expect(receiptType({ type: "image/jpg" })).toBe("image/jpeg");
    expect(checkReceipt({ type: "", name: "IMG_0001.heic", size: 100 })).toBeNull();
  });

  it("stores receipts under the owner's folder, as the storage policy requires", () => {
    expect(receiptPath("user-1", "entry-1", "att-1", "image/jpeg")).toBe("user-1/entry-1/att-1.jpg");
    expect(receiptPath("user-1", "entry-1", "att-1", "application/pdf")).toBe("user-1/entry-1/att-1.pdf");
  });
});
