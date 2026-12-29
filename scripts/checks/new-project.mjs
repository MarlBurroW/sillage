/** The folder new projects go to, on a desk: a key in the field, and the window behind it, which takes a path. */
export async function chooseProjectsFolder(page, path) {
  await page.getByRole('button', { name: /^Dossier des projets, / }).click()
  const window = page.getByRole('dialog', { name: 'Dossier des projets', exact: true })
  await window.getByLabel('Chemin absolu du dossier', { exact: true }).fill(path)
  await page.keyboard.press('Enter')
  await window.waitFor({ state: 'detached' })
}
