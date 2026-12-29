/**
 * The parts of a page that have an address (`?section=`). A phone lists them as the links of a
 * navigation; from 768 px they are the tabs of the page's bar, one `tablist`, where a tab may say
 * how many lines it holds after its name.
 */
export function pageTabs(page, name, width) {
  const phone = width < 768
  const strip = page.getByRole(phone ? 'navigation' : 'tablist', { name, exact: true })
  const tabs = strip.getByRole(phone ? 'link' : 'tab')
  const tab = (label) => phone ? strip.getByRole('link', { name: label, exact: true })
    : strip.getByRole('tab', { name: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( \\d+)?$`) })
  const current = (label) => tab(label).and(page.locator(phone ? '[aria-current=page]' : '[aria-selected=true]'))
  return { strip, tabs, tab, current }
}
