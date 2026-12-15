# Calibrador Arbus Café — App Web Offline (PWA)

Aplicativo web progressivo (PWA) 100% offline para calibração de pulverizador turboatomizador **Arbus** na cafeicultura, sem dependências externas.

## Estrutura do Projeto

- `index.html` — Interface principal e metadados PWA (Android, iOS e Desktop).
- `styles.css` — Tema de alto contraste para leitura no sol, layout responsivo e ficha A4 de impressão.
- `app.js` — Motor de cálculo, cronômetro de campo, proveta, receita de calda, copa/tabelas, perfis salvos offline (com backup JSON) e registro do Service Worker.
- `sw.js` — Service Worker com cache offline completo (Cache-First).
- `manifest.webmanifest` — Manifesto instalável com atalhos rápidos.
- `icons/` — Ícones SVG e PNG (`192x192`, `512x512`, `maskable` e `apple-touch-icon`).
- `iniciar-app.bat` — Atalho para abrir o app em `http://localhost:8080` no Windows.

## Como usar localmente no Windows

1. Dê um duplo clique em `iniciar-app.bat` (ou rode `python -m http.server 8080` nesta pasta).
2. O navegador abrirá `http://localhost:8080`.
3. Clique em **⬇ Instalar** no cabeçalho (ou no ícone de instalação da barra de endereço do Chrome/Edge) para instalar como aplicativo independente. Depois de instalado, funciona **100% sem internet**.

## Como instalar no celular (para usar na roça sem sinal)

Publique esta pasta em qualquer hospedagem estática gratuita com HTTPS (como **GitHub Pages**, **Netlify** ou **Cloudflare Pages**):
- **Android (Chrome/Edge):** abra o link uma vez com internet e toque em **⬇ Instalar** no topo do app.
- **iPhone (Safari):** abra o link, toque em **Compartilhar** → **Adicionar à Tela de Início**.

A partir daí, o app abre direto da tela inicial mesmo sem sinal de celular ou Wi-Fi, salvando suas calibrações e perfis localmente no aparelho.
