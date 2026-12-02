import './dashboard.css';

const TASKS: [string, string, string][] = [
  ['Ship onboarding email', 'Ada', 'In progress'],
  ['Fix invoice rounding', 'Grace', 'Review'],
  ['Migrate search index', 'Linus', 'Blocked'],
  ['Write release notes', 'Margaret', 'Done'],
  ['Audit cookie banner', 'Alan', 'In progress'],
  ['Upgrade payment SDK', 'Barbara', 'Todo'],
];

export type Dashboard = {
  throwConsoleError(): void;
  fireFailingRequest(): Promise<void>;
};

/** A deliberately ordinary admin page: something to record, annotate, mask and break. */
export function mountDashboard(root: HTMLElement): Dashboard {
  root.innerHTML = `
    <div class="dash">
      <nav class="dash-nav" aria-label="Sections">
        <strong>Taskboard</strong>
        <a href="#overview" aria-current="page">Overview</a>
        <a href="#tasks">Tasks</a>
        <a href="#team">Team</a>
        <a href="#billing">Billing</a>
        <div class="dash-nav-feedback">
          <span>Need a hand?</span>
          <div id="feedback-slot"></div>
        </div>
      </nav>
      <main class="dash-main">
        <h1 id="overview">Overview</h1>
        <div class="dash-cards">
          <div class="dash-card"><p>Open tasks</p><strong>24</strong></div>
          <div class="dash-card"><p>Done this week</p><strong>11</strong></div>
          <div class="dash-card"><p>Blocked</p><strong>3</strong></div>
        </div>
        <section class="dash-panel" id="tasks">
          <h2>Tasks</h2>
          <table class="dash-table">
            <thead><tr><th>Task</th><th>Owner</th><th>Status</th></tr></thead>
            <tbody>${TASKS.map(([task, owner, status]) => `<tr><td>${task}</td><td>${owner}</td><td>${status}</td></tr>`).join('')}</tbody>
          </table>
        </section>
        <section class="dash-panel">
          <h2>New task</h2>
          <form class="dash-form" id="task-form">
            <label>Title <input name="title" placeholder="What needs doing?" /></label>
            <label>Notes <textarea name="notes" rows="2" data-ho-mask placeholder="Masked in replays"></textarea></label>
            <label>Access password <input name="password" type="password" autocomplete="off" /></label>
            <button type="submit">Add task</button>
          </form>
        </section>
        <section class="dash-panel dash-secret" data-ho-block>
          <h2>Billing details</h2>
          <p>Card ending 4242. This panel uses <code>data-ho-block</code>, so replays and screenshots skip it.</p>
        </section>
        <section class="dash-panel">
          <h2>Make something go wrong</h2>
          <div class="dash-actions">
            <button type="button" id="throw-error">Throw a console error</button>
            <button type="button" id="failing-request">Fire a failing request</button>
          </div>
        </section>
      </main>
    </div>`;

  const dashboard: Dashboard = {
    throwConsoleError() {
      console.error('Playground: simulated console error');
    },
    async fireFailingRequest() {
      await fetch('/mock/not-found').catch(() => undefined);
    },
  };
  root
    .querySelector('#throw-error')!
    .addEventListener('click', () => dashboard.throwConsoleError());
  root
    .querySelector('#failing-request')!
    .addEventListener('click', () => void dashboard.fireFailingRequest());
  root.querySelector('#task-form')!.addEventListener('submit', (event) => event.preventDefault());
  return dashboard;
}
