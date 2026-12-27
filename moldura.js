'use strict';
// Não deixa outro site abrir esta página dentro de uma moldura para enganar quem toca nos botões.
if (window.top !== window.self) { document.documentElement.hidden = true; try { window.top.location = window.self.location.href; } catch (e) { /* fica escondida */ } }
