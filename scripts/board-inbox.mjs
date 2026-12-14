// Inbox lives on the board. From another section, reach Issues via the rail or phone home.
export async function boardInbox(page, compact) {
  const button = page.getByRole("button", { name: /^Inbox, \d+ unread$/ }).filter({ visible: true });
  const issues = page.getByRole("button", { name: /^Issues/ }).filter({ visible: true }).first();
  if (compact) {
    // Opening Multica can still be mounting the home screen.
    const destination = button.or(issues).first();
    await destination.waitFor({ timeout: 1000 }).catch(() => {});
    for (let i = 0; i < 4 && !(await destination.isVisible()); i++) {
      await page.goBack();
      await page.waitForTimeout(500);
    }
  }
  if (!(await button.count())) await issues.click();
  await button.waitFor({ timeout: 30_000 });
  return button;
}
