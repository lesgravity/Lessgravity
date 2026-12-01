<p align="center">
  <a href="https://github.com/lesgravity/Lessgravity">
    <img src="build/icon.png" alt="Lessgravity" width="112">
  </a>
</p>

<h1 align="center">Lessgravity</h1>

<p align="center">
  Кросс-ИИ агентная оболочка: рабочие пространства, песочницы, консоль подписок<br>
  и полный контроль над <a href="https://github.com/lesgravity/lessgravity-engine">Lessgravity Engine</a> — без SSH.
</p>

<p align="center">
  <a href="https://github.com/lesgravity/Lessgravity/actions/workflows/release-desktop.yml"><img alt="Desktop release" src="https://img.shields.io/github/actions/workflow/status/lesgravity/Lessgravity/release-desktop.yml?style=flat-square&branch=main&label=desktop%20build" /></a>
  <img alt="Electron" src="https://img.shields.io/badge/electron-35-47848f?style=flat-square&logo=electron&logoColor=white" />
  <img alt="React" src="https://img.shields.io/badge/react-19-61dafb?style=flat-square&logo=react&logoColor=black" />
  <img alt="Vite" src="https://img.shields.io/badge/vite-6-646cff?style=flat-square&logo=vite&logoColor=white" />
  <a href="https://github.com/lesgravity/lessgravity-engine"><img alt="Engine" src="https://img.shields.io/badge/engine-lessgravity--engine-2496ed?style=flat-square&logo=docker&logoColor=white" /></a>
</p>

<p align="center">
  <a href="#возможности">Возможности</a> ·
  <a href="#быстрый-старт">Быстрый старт</a> ·
  <a href="#подключение-к-движку">Подключение</a> ·
  <a href="#сборка-и-релизы">Сборка и релизы</a> ·
  <a href="#структура-проекта">Структура</a>
</p>

---

**Lessgravity** — десктопное (Electron) и веб-приложение для работы с агентами, подписками и песочницами Lessgravity. Сам агент, аккаунты, чаты и файлы живут в **Lessgravity Engine** (Docker на вашем ПК или на удалённом сервере) — поэтому задачи продолжают выполняться, даже если вы закроете приложение или выключите компьютер.

## Возможности

- **Запуск движка в один клик.** Локальный Docker-контейнер из `ghcr.io/lesgravity/lessgravity-engine:latest` или из локальной папки: `.env` создаётся автоматически, админ-ключ подхватывается сам, веб-админка открывается сразу.
- **Ручное подключение к любому серверу.** Master-ключ из `.env` либо пользовательский User API Key с личными аккаунтами, квотами и ограничением по моделям.
- **Единый каталог моделей** из всех подписок (Antigravity, Claude, Codex, Copilot, GLM, Gemini, DeepSeek, OpenRouter, CLIProxyAPI) в одном выпадающем списке.
- **Консоль аккаунтов и квот** (по мотивам `Antigravity-Manager`): дашборд квот, рекомендованный аккаунт, Grid/List, OAuth 2.0 + Local OAuth Helper (изолированный прокси только для окна входа), пакетный JSON-импорт/экспорт, 429/403-бейджи, привязка прокси к аккаунту.
- **Прокси, `sing-box` и Canary-обход блокировок** (по мотивам `confeden/Antigravity`): HTTP/SOCKS5 + VLESS/Reality/VMess/SS/Trojan/Hysteria2 и подписки, проверка реального ответа API (а не пинга), правила доменов, DoH, IPv4.
- **Рабочее пространство агента.** Проекты и сессии, живой таймлайн шагов и инструментов, план-трекер, инспектор песочницы и `temp/`, просмотр файлов и diff'ов, статистика контекста (токены, кэш, стоимость) и сжатие истории в `temp/context`.
- **Local PC Bridge с ручным подтверждением.** Агент знает, онлайн ли ваш ПК; любой доступ к локальным файлам, командам и `localhost` требует явного «Разрешить 1 раз» / «Отклонить».
- **Полная админка без SSH:** пользователи, ключи, квоты, модели, прокси, настройки, аудит и управление локальным Docker-контейнером прямо из интерфейса.

## Быстрый старт

Нужны Node.js 20+ и (для локального движка) Docker Desktop.

```bash
git clone https://github.com/lesgravity/Lessgravity.git
cd Lessgravity
npm install

npm run dev:web       # только веб-интерфейс: http://127.0.0.1:5173
npm run dev:electron  # десктоп-приложение в режиме разработки
```

## Подключение к движку

| Сценарий | Что нужно |
| --- | --- |
| **Локальный Docker** | Docker Desktop запущен → в клиенте «Локальный движок»; контейнер, `.env`, ключ и админ-доступ создаются автоматически |
| **Свой сервер** | URL движка (`http://host:8787`) + `LESSGRAVITY_ADMIN_KEY` из `.env` на сервере |
| **Ограниченный доступ** | URL + User API Key (`lg_usr_...`) с личными аккаунтами и квотами |

Поднять движок вручную: см. [lessgravity-engine → Быстрый старт](https://github.com/lesgravity/lessgravity-engine#быстрый-старт).

## Сборка и релизы

```bash
npm run build          # vite (web) + tsc (electron) -> dist/, dist-electron/
npm run typecheck      # проверка типов обоих таргетов

npm run package:mac    # .dmg
npm run package:win    # .exe (portable)
npm run package:linux  # AppImage + .deb
```

CI (`.github/workflows/release-desktop.yml`) собирает Windows/Linux/macOS-артефакты на каждый тег `v*` и публикует GitHub Release; вручную — через `workflow_dispatch`.

## Структура проекта

```
├── electron/
│   ├── main.ts               # окно, IPC, меню, tray-логика
│   ├── docker-manager.ts     # локальный контейнер: создание .env, старт, ключи
│   ├── oauth-helper.ts       # изолированный прокси для окна OAuth
│   ├── pc-bridge-client.ts   # WebSocket-мост «сервер ↔ ваш ПК»
│   └── preload.ts            # безопасный мост contextBridge
├── src/
│   ├── api.ts                # HTTP/WS-клиент движка, типы запросов
│   ├── App.tsx               # роутинг по экранам приложения
│   └── components/
│       ├── ConnectScreen / DashboardView / GatewayView
│       ├── AccountsView + accounts/       # аккаунты, квоты, OAuth, прокси
│       ├── ProxiesView / MonitorView / AdminView / CommandPalette
│       └── workspace/        # чат, таймлайн, песочница, ресурсы сессии
├── scripts/                  # запуск Electron в дев-режиме, переименование CJS
└── build/                    # иконки для electron-builder
```

## Ссылки

- **Движок:** [lesgravity/lessgravity-engine](https://github.com/lesgravity/lessgravity-engine) · образ [`ghcr.io/lesgravity/lessgravity-engine`](https://github.com/lesgravity/lessgravity-engine/pkgs/container/lessgravity-engine)
- **Релизы клиента:** [GitHub Releases](https://github.com/lesgravity/Lessgravity/releases)

---

Lessgravity не связан с Anthropic, Google, OpenAI и командой OpenCode; все торговые марки принадлежат их владельцам.
