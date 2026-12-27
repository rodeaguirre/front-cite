// Synthetic demo app: every record below is generated, no real people or companies.
const STATES = ["activo", "pausado", "baja"];
const CITIES = ["Ciudad Norte", "Villa Sur", "Puerto Este", "Valle Oeste"];
const clients = Array.from({ length: 60 }, (_, i) => {
  const n = String(i + 1).padStart(3, "0");
  return {
    id: n,
    name: `Empresa Demo ${n}`,
    state: STATES[i % 3],
    city: CITIES[i % 4],
    since: `2025-${String((i % 12) + 1).padStart(2, "0")}-${String((i % 27) + 1).padStart(2, "0")}`,
    owner: `Equipo ${String.fromCharCode(65 + (i % 5))}`,
  };
});

const app = document.getElementById("app");
const icon = '<svg viewBox="0 0 16 16" aria-hidden="true" data-testid="add-icon"><path d="M8 2v12M2 8h12" stroke="currentColor" stroke-width="2" fill="none"/></svg>';
const log = [];
window.demoLog = log;

function el(html) {
  const t = document.createElement("template");
  t.innerHTML = html.trim();
  return t.content;
}

function listView() {
  const params = new URLSearchParams(location.search);
  const filter = params.get("estado") ?? "";
  const rows = clients.filter((c) => !filter || c.state === filter);
  app.replaceChildren(el(`
    <div class="toolbar">
      <h1>Clientes</h1>
      <input type="search" id="search" placeholder="Buscar cliente" aria-label="Buscar cliente">
      <label for="state-filter" class="sr">Estado</label>
      <select id="state-filter" data-testid="state-filter">
        <option value="">Todos</option>${STATES.map((s) => `<option value="${s}" ${s === filter ? "selected" : ""}>${s}</option>`).join("")}
      </select>
      <div class="hover-menu"><button class="btn" id="hover-trigger">Vistas ▾</button>
        <div class="menu" role="menu"><button role="menuitem">Vista compacta</button><button role="menuitem">Vista completa</button></div></div>
      <div class="menu-wrap">
        <button class="btn" id="actions" aria-haspopup="menu" aria-expanded="false" data-testid="actions-menu">Acciones ▾</button>
        <div class="menu" role="menu" id="actions-menu" hidden>
          <button role="menuitem" data-testid="export-csv">Exportar CSV</button>
          <button role="menuitem">Asignar responsable</button>
          <button role="menuitem">Archivar seleccionados</button>
        </div>
      </div>
      <button class="btn primary" data-testid="add-client" id="add-client">${icon}<span>Agregar cliente</span></button>
    </div>
    <table data-testid="clients-table">
      <thead><tr><th>Nombre</th><th>Estado</th><th>Ciudad</th><th>Alta</th><th>Responsable</th></tr></thead>
      <tbody>${rows.map((c) => `<tr data-id="${c.id}"><td><a href="/clientes/${c.id}" data-link>${c.name}</a></td><td><span class="status ${c.state}">${c.state}</span></td><td>${c.city}</td><td>${c.since}</td><td>${c.owner}</td></tr>`).join("")}</tbody>
    </table>
    <h2>Actividad</h2>
    <canvas id="chart" width="600" height="160" aria-label="Gráfico de actividad"></canvas>
    <h2>Notas</h2>
    <div contenteditable="true" id="notes" aria-label="Notas"></div>
  `));
  const menu = document.getElementById("actions-menu");
  const trigger = document.getElementById("actions");
  trigger.addEventListener("click", (e) => {
    e.stopPropagation();
    menu.hidden = !menu.hidden;
    trigger.setAttribute("aria-expanded", String(!menu.hidden));
  });
  // Typical transient-menu behaviour: closes on outside click, Escape or any page key press.
  document.addEventListener("click", () => { menu.hidden = true; }, { once: false });
  window.addEventListener("keydown", (e) => { if (e.key !== "Tab") menu.hidden = true; });
  document.getElementById("add-client").addEventListener("click", () => {
    log.push("add-client");
    openModal();
  });
  document.getElementById("state-filter").addEventListener("change", (e) => {
    const v = e.target.value;
    history.pushState({}, "", v ? `/clientes?estado=${v}` : "/clientes");
    render();
  });
  const ctx = document.getElementById("chart").getContext("2d");
  ctx.fillStyle = "#2563eb";
  for (let i = 0; i < 12; i++) ctx.fillRect(20 + i * 46, 150 - ((i * 37) % 120), 30, (i * 37) % 120);
}

function openModal() {
  const m = el(`<div class="modal-backdrop" data-testid="modal"><div class="modal" role="dialog" aria-label="Nuevo cliente">
    <h2>Nuevo cliente</h2><label for="new-name">Nombre</label><input type="text" id="new-name">
    <p><button class="btn" id="close-modal">Cerrar</button></p></div></div>`);
  document.body.append(m);
  document.getElementById("close-modal").addEventListener("click", () => document.querySelector(".modal-backdrop").remove());
}

function detailView(id) {
  const c = clients.find((x) => x.id === id);
  app.replaceChildren(el(c ? `<div class="card"><h1>${c.name}</h1><p>Estado: ${c.state}</p><p>Ciudad: ${c.city}</p><p><a href="/clientes" data-link>← Volver</a></p></div>` : "<p>No encontrado</p>"));
}

function settingsView() {
  app.replaceChildren(el(`<div class="card"><h1>Configuración</h1>
    <label for="api-token">Token de integración</label><input type="text" id="api-token" autocomplete="off" data-frontend-cite-mask>
    <label for="password">Contraseña</label><input type="password" id="password">
    <label for="bio">Descripción</label><textarea id="bio"></textarea>
    <p><button class="btn" id="save" data-testid="save-settings">Guardar</button></p></div>`));
  document.getElementById("save").addEventListener("click", () => log.push("save"));
}

function render() {
  const path = location.pathname;
  const m = path.match(/^\/clientes\/(\d{3})$/);
  if (m) detailView(m[1]);
  else if (path.startsWith("/configuracion")) settingsView();
  else listView();
}

document.addEventListener("click", (e) => {
  const a = e.target.closest("a[data-link]");
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey) return;
  e.preventDefault();
  history.pushState({}, "", a.getAttribute("href"));
  render();
});
window.addEventListener("popstate", render);
render();
