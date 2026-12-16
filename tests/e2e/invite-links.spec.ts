import { expect, test } from "@playwright/test";
import { newInviteCode } from "./support/invite";

/**
 * One-time invite links: the person who was sent a link can make an account, and
 * the same link forwarded to anyone else no longer works. With no link at all the
 * sign-up form is not offered.
 */

const PIN = "480913";

test("an invite link makes one account and then stops working", async ({ page, browser, browserName }) => {
  const link = `/sign-up/?invite=${await newInviteCode()}`;

  await page.goto(link);
  await page.getByLabel("Username").fill(`e2e-invite-${Date.now()}-${browserName}`);
  await page.getByLabel("PIN", { exact: true }).fill(PIN);
  await page.getByLabel("Confirm PIN").fill(PIN);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/dashboard\/$/);

  // The same link, forwarded to someone else
  const other = await browser.newPage();
  await other.goto(link);
  await expect(other.getByRole("heading", { name: "Can't create an account" })).toBeVisible();
  await expect(other.getByText(/invite link/)).toContainText("already been used");
  await expect(other.getByLabel("Username")).toHaveCount(0);

  // No link at all
  await other.goto("/sign-up/");
  await expect(other.getByText(/invite link/)).toContainText("need an invite link");
  await other.close();
});
