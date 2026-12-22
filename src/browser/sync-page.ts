import type { SyncPlan } from '~/app/sync-application'
import type { SprintSession } from '~/domain/sprint-session'

import { PAGE_READY, workoutsPassedThrough } from './myfreelap-passthrough'
import { choiceFrom, planCard, syncCard, targetOptions, unsyncCard, workoutRows } from './page-views'
import type { PagesRuntime } from './pages-runtime'

export interface SyncPageOptions {
  readonly document: Document
  readonly runtime: PagesRuntime
  /** The page's address as it loaded: MyFreelap sends the athlete back with `?code=&state=`. */
  readonly address: string
  /** Sends the athlete to MyFreelap's sign-in page. */
  readonly navigate: (url: string) => void
  /** Takes the code and state back out of the address bar once they have been used. */
  readonly replaceAddress: (url: string) => void
  readonly now: () => Date
  /** The window this page runs in: where the bookmarklet's handover arrives. */
  readonly window: Pick<Window, 'addEventListener'>
  /** The MyFreelap tab that opened this page with the bookmarklet, if one did. */
  readonly opener: Pick<Window, 'postMessage'> | null
}

/** How far back "Fetch my workouts" looks: a training block, not a whole history. */
const RECENT_DAYS = 90
const DAY_MS = 86_400_000

const DRAG_THE_BOOKMARK = 'That is a bookmark, not a button for this page. Drag it to your bookmarks bar '
  + '(Ctrl+Shift+B shows the bar), then click it there while you are on app.freelap.com, signed in.'

/**
 * The hosted app's one page: a driving adapter, like the CLI. It reads what the athlete asks for
 * off the page, hands it to `SyncApplication`, and shows the answer. Nothing here decides
 * anything a sync depends on.
 */
export class SyncPage {
  private readonly document: Document
  private plannedSourceIds: readonly string[] = []
  private syncedActivityId: string | null = null

  constructor(private readonly options: SyncPageOptions) {
    this.document = options.document
  }

  async start(): Promise<void> {
    this.listen()
    this.listenForMyFreelapsPage()
    await this.attempt(async () => {
      await this.finishSignIn()
      await this.showLinks()
      await this.showWorkouts()
    })
  }

  private listen(): void {
    this.on('#sign-in-icu', 'click', () => this.beginIntervalsIcuSignIn())
    this.on('#link-myfreelap', 'click', () => this.beginMyFreelapSignIn())
    this.on('#myfreelap-passthrough', 'click', (event) => this.explainTheBookmark(event))
    this.on('#fetch-workouts', 'click', () => this.fetchWorkouts())
    this.on('#workouts-file', 'change', () => this.readWorkoutsFile())
    this.on('#plan', 'click', () => this.planSelected())
    this.on('#sync', 'click', () => this.syncPlanned())
    this.on('#unsync', 'click', () => this.unsyncWritten())
    this.on('#forget-me', 'click', () => this.forgetMe())
  }

  /**
   * Takes the workouts the bookmarklet hands over from MyFreelap's own page, and tells that page
   * this one is listening. Anything from another origin or another window is ignored.
   */
  private listenForMyFreelapsPage(): void {
    const { opener, runtime } = this.options
    if (!opener) return

    const from = { freelapOrigin: runtime.myFreelapAppOrigin(), opener }
    this.options.window.addEventListener('message', (event) => {
      const workouts = workoutsPassedThrough(event, from)
      if (workouts !== null) void this.attempt(() => this.importHandedOver(workouts))
    })
    opener.postMessage({ type: PAGE_READY }, from.freelapOrigin)
  }

  private async importHandedOver(workouts: string): Promise<void> {
    await (await this.requireIntervalsIcu()).app.importMyFreelapWorkouts(workouts)
    await this.showWorkouts()
  }

  /** The bookmark is a link, so it looks clickable here, where MyFreelap's sign-in is out of reach. */
  private async explainTheBookmark(event: Event): Promise<void> {
    event.preventDefault()
    this.showMessage(DRAG_THE_BOOKMARK)
  }

  private async beginIntervalsIcuSignIn(): Promise<void> {
    const signIn = this.options.runtime.intervalsIcuSignIn()
    if (!signIn) return

    const { url, pending } = await signIn.begin()
    await (await this.options.runtime.links()).rememberPendingSignIn({ provider: 'intervals.icu', ...pending })
    this.options.navigate(url)
  }

  private async beginMyFreelapSignIn(): Promise<void> {
    const authorization = this.options.runtime.myFreelapAuthorization()
    if (!authorization) return

    const { url, pending } = await authorization.begin()
    await (await this.options.runtime.links()).rememberPendingSignIn({ provider: 'myfreelap', ...pending })
    this.options.navigate(url)
  }

  /**
   * intervals.icu or MyFreelap has sent the athlete back with a code: take it out of the address,
   * check it answers a sign-in this page started, and exchange it with that sign-in's verifier.
   */
  private async finishSignIn(): Promise<void> {
    const address = new URL(this.options.address)
    const code = address.searchParams.get('code')
    const state = address.searchParams.get('state')
    if (!code && !state) return

    this.options.replaceAddress(`${address.origin}${address.pathname}`)
    const links = await this.options.runtime.links()
    const pending = await links.takePendingSignIn()
    if (!code || pending?.state !== state) {
      throw new Error('That sign-in was not started from this page, so it was not used. Sign in again.')
    }

    if (pending.provider === 'intervals.icu') {
      const signedIn = await this.require(this.options.runtime.intervalsIcuSignIn()).complete(code, pending.verifier)
      await links.linkIntervalsIcu({ kind: 'oauth', ...signedIn })
      return
    }
    const authorization = this.require(this.options.runtime.myFreelapAuthorization())
    await links.linkMyFreelap(await authorization.complete(code, pending.verifier))
  }

  private require<T>(signIn: T | null): T {
    if (!signIn) throw new Error('This page can no longer sign in there. Sign in again.')
    return signIn
  }

  private async fetchWorkouts(): Promise<void> {
    const linked = await this.requireIntervalsIcu()
    const source = await this.options.runtime.myFreelapSource(this.options.runtime.timezone())
    const today = this.options.now()

    await linked.app.importFrom(source, {
      from: new Date(today.getTime() - RECENT_DAYS * DAY_MS).toISOString().slice(0, 10),
      to: today.toISOString().slice(0, 10),
    })
    await this.showWorkouts()
  }

  private async readWorkoutsFile(): Promise<void> {
    const file = this.input('#workouts-file').files?.[0]
    if (!file) return

    await (await this.requireIntervalsIcu()).app.importMyFreelapWorkouts(await file.text())
    await this.showWorkouts()
  }

  private async planSelected(): Promise<void> {
    const { app } = await this.requireIntervalsIcu()
    const sourceIds = [...this.document.querySelectorAll<HTMLInputElement>('#workouts tbody input:checked')]
      .map((box) => box.value)
    if (sourceIds.length === 0) throw new Error('Tick the workouts to plan first.')

    const plans: SyncPlan[] = []
    const cards: HTMLElement[] = []
    for (const sourceId of sourceIds) {
      const plan = await app.planSync(sourceId)
      plans.push(plan)
      cards.push(planCard(this.document, plan, await app.previewFor(plan)))
    }

    this.plannedSourceIds = sourceIds
    this.element('#plan-result').replaceChildren(...cards)
    this.element('#target').replaceChildren(...targetOptions(this.document, plans))
    this.setEnabled(['#target', '#sync'], true)
  }

  private async syncPlanned(): Promise<void> {
    const { app } = await this.requireIntervalsIcu()
    const choice = choiceFrom((this.element('#target') as HTMLSelectElement).value)
    const sessions = await this.plannedSessions()

    const outcome = await app.syncMany(this.plannedSourceIds, choice)

    this.syncedActivityId = outcome.activityId
    this.element('#sync-result').replaceChildren(syncCard(this.document, outcome, sessions))
    this.element('#unsync').hidden = false
  }

  private async unsyncWritten(): Promise<void> {
    if (!this.syncedActivityId) return

    const outcome = await (await this.requireIntervalsIcu()).app.unsync(this.syncedActivityId)
    this.syncedActivityId = null
    this.element('#sync-result').replaceChildren(unsyncCard(this.document, outcome))
    this.element('#unsync').hidden = true
  }

  private async forgetMe(): Promise<void> {
    await this.options.runtime.forgetEverything()
    this.plannedSourceIds = []
    this.syncedActivityId = null
    for (const selector of ['#workouts tbody', '#plan-result', '#sync-result', '#target']) {
      this.element(selector).replaceChildren()
    }
    this.element('#unsync').hidden = true
    this.showStatus('#icu-status', null)
    this.showStatus('#myfreelap-status', null)
    this.setEnabled(['#fetch-workouts', '#workouts-file', '#plan', '#target', '#sync'], false)
    this.showMessage('This browser no longer holds any of your keys, tokens or workouts.')
  }

  private async showLinks(): Promise<void> {
    const links = await this.options.runtime.links()
    const icu = await links.intervalsIcu()
    const myfreelap = await links.myFreelap()
    const canSignIn = this.options.runtime.myFreelapAuthorization() !== null
    const canSignInToIcu = this.options.runtime.intervalsIcuSignIn() !== null

    this.element('#sign-in-icu').hidden = !canSignInToIcu
    this.element('#icu-sign-in-unavailable').hidden = canSignInToIcu
    this.showStatus('#icu-status', icu ? `Linked to intervals.icu as ${icu.athleteName || icu.athleteId}` : null)
    this.showStatus('#myfreelap-status', myfreelap ? 'Linked to MyFreelap' : null)
    this.element('#link-myfreelap').hidden = !canSignIn
    this.element('#myfreelap-unavailable').hidden = canSignIn
    this.element('#myfreelap-passthrough').setAttribute('href', this.options.runtime.myFreelapPassthrough())
    this.setEnabled(['#workouts-file'], icu !== null)
    this.setEnabled(['#fetch-workouts'], icu !== null && myfreelap !== null)
  }

  private async showWorkouts(): Promise<void> {
    const linked = await this.options.runtime.application()
    const sessions = linked ? await linked.app.importedSessions() : []

    this.element('#workouts tbody').replaceChildren(...workoutRows(this.document, sessions))
    this.setEnabled(['#plan'], sessions.length > 0)
  }

  private async plannedSessions(): Promise<SprintSession[]> {
    const { app } = await this.requireIntervalsIcu()
    const sessions = await Promise.all(this.plannedSourceIds.map((sourceId) => app.findSession(sourceId)))

    return sessions.filter((session): session is SprintSession => session !== null)
  }

  private async requireIntervalsIcu(): Promise<NonNullable<Awaited<ReturnType<PagesRuntime['application']>>>> {
    const linked = await this.options.runtime.application()
    if (!linked) throw new Error('Link intervals.icu first.')

    return linked
  }

  private on(selector: string, type: string, handler: (event: Event) => Promise<void>): void {
    this.element(selector).addEventListener(type, (event) => {
      void this.attempt(() => handler(event))
    })
  }

  /** Every action reports its own failure on the page, in words the athlete can act on. */
  private async attempt(action: () => Promise<void>): Promise<void> {
    this.showMessage(null)
    try {
      await action()
    } catch (error) {
      this.showMessage(error instanceof Error ? error.message : String(error))
    }
  }

  private showStatus(selector: string, linked: string | null): void {
    const status = this.element(selector)
    status.textContent = linked ?? 'Not linked'
    status.classList.toggle('linked', linked !== null)
  }

  private showMessage(text: string | null): void {
    const message = this.element('#message')
    message.textContent = text ?? ''
    message.hidden = text === null
  }

  private setEnabled(selectors: readonly string[], enabled: boolean): void {
    for (const selector of selectors) {
      (this.element(selector) as HTMLInputElement | HTMLButtonElement).disabled = !enabled
    }
  }

  private input(selector: string): HTMLInputElement {
    return this.element(selector) as HTMLInputElement
  }

  private element(selector: string): HTMLElement {
    const found = this.document.querySelector<HTMLElement>(selector)
    if (!found) throw new Error(`The page has no ${selector}`)

    return found
  }
}
