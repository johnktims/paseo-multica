// The phone's navigation is one tap from Inbox. Sections opened from it can go Back.
export async function phoneNavigation(page) {
  const nav = page.getByRole("button", { name: "Open Search", exact: true }).filter({ visible: true }).first();
  // The plugin's More, not the one in Paseo's own sidebar (still in the page, sliding shut, on a phone).
  const menu = page.getByRole("button", { name: "More", exact: true }).and(page.locator(':not([data-testid="sidebar-more"])')).filter({ visible: true }).first();
  for (let i = 0; i < 5; i++) {
    await nav.or(menu).first().waitFor({ timeout: 800 }).catch(() => {});
    if (await nav.isVisible()) return;
    if (await menu.isVisible()) {
      await menu.click();
      await nav.waitFor();
      return;
    }
    await page.goBack();
  }
  await nav.waitFor();
}

export async function boardInbox(page, compact) {
  const button = page.getByRole("button", { name: /^Inbox, \d+ unread$/ }).filter({ visible: true }).first();
  if (compact && !(await button.isVisible())) await phoneNavigation(page);
  await button.waitFor({ timeout: 30_000 });
  return button;
}
