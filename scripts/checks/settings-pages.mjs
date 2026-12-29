/**
 * Settings as one uses them on a phone and on a computer, where the same act is not always in the
 * same place: what the checks of several of its pages share.
 */

/** Settings › Other agents, and the page of one of them, as an administrator uses them. */
export function agentPages(page, t, phone) {
  const button = (name, within = page) => within.getByRole('button', { name: t(name), exact: true })
  return {
    /** « From the registry » or « By a command »: a button each on a phone, one with a menu on a computer. */
    async add(from, on = page) {
      if (phone) return button(`acp.list.${from}`, on).click()
      await button('acp.form.add', on).click()
      await on.getByRole('menuitem', { name: t(`acp.list.${from}`), exact: true }).click()
    },
    /** Said by a badge beside the version on a phone, by the line that has the check on a computer. */
    ready: (label, on = page) => on.getByText(phone ? t('acp.state.ready') : t('cliState.ready', { label }), { exact: true }).first().waitFor(),
    /** What asks before something is deleted for good. */
    asked: () => page.getByRole('dialog'),
  }
}
