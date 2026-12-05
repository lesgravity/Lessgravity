<p align="center">
  <a href="https://github.com/lesgravity/Lessgravity">
    <img src="assets/logo.svg" alt="Lessgravity" width="112">
  </a>
</p>

<h1 align="center">Lessgravity</h1>

<p align="center">
  Кросс-ИИ агентная оболочка: рабочие пространства, песочницы, телеметрия квот,<br>
  оркестраторы моделей и полный контроль над <a href="https://github.com/lesgravity/lessgravity-engine">Lessgravity Engine</a> — без SSH.
</p>

<p align="center">
  <a href="https://github.com/lesgravity/Lessgravity/actions/workflows/release-desktop.yml"><img alt="Desktop release" src="https://img.shields.io/github/actions/workflow/status/lesgravity/Lessgravity/release-desktop.yml?style=flat-square&branch=main&label=desktop%20build" /></a>
  <img alt="Electron" src="https://img.shields.io/badge/electron-35-47848f?style=flat-square&logo=electron&logoColor=white" />
  <img alt="React" src="https://img.shields.io/badge/react-19-61dafb?style=flat-square&logo=react&logoColor=black" />
  <img alt="TypeScript" src="https://img.shields.io/badge/typescript-5.8-3178c6?style=flat-square&logo=typescript&logoColor=white" />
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

**Lessgravity** — десктопное (Electron) и веб-приложение для работы с ИИ-агентами, подписками, API-ключами и песочницами. Сам агент, пулы аккаунтов, очереди сообщений и файлы живут в **Lessgravity Engine** (Docker на вашем ПК или на удалённом сервере) — поэтому задачи продолжают выполняться, даже если вы закроете приложение или выключите компьютер.

## Возможности

- **Рабочее пространство агента:** проекты и сессии, живой таймлайн шагов и размышлений, сворачиваемый трекер плана выполнения, интерактивные опросники агента с вариантами выбора (`session_ask_user`), кнопка «Продолжить» после остановок и встроенное улучшение промптов.
- **Импорт сессий и проектов с ПК:** автоматическое обнаружение и перенос диалогов и проектов из установленных ИИ-приложений (Claude Code, OpenAI Codex CLI, Antigravity IDE, Gemini CLI, GitHub Copilot VS Code, ZCode) с дедупликацией.
- **Мульти-терминалы и строгая изоляция песочницы:** агент может открывать и держать несколько постоянных терминалов в рамках сессии (изолированные в песочнице сервера или локальные на ПК через PC Bridge), сохраняя `cwd`/окружение и сжимая вывод для экономии выходных токенов.
- **Плагины и скиллы (совместимость с Claude Code):** раздел «Плагины» слева снизу — поддержка формата Lessgravity и Claude Code (`.claude-plugin/plugin.json`, `SKILL.md`, `commands/*.md`, `agents/*.md`, `.mcp.json`, `hooks/hooks.json`), сканирование локальных плагинов и импорт из GitHub.
- **Настройки в стиле Harness:** окно настроек слева снизу (`⌘,`) с поиском по разделам и отдельной вкладкой «Плагины», где каждый установленный плагин рендерит собственную схему параметров (`settingsSchema`).
- **2-значные версии (`MAJOR.MINOR`) и автообновление:** синхронизация Desktop-клиента и Docker-сервера по первой цифре версии (`2.0`, `2.1`…), отображение версий сервера и клиента в левой панели, переключение версий и отключение автообновления в настройках и админке.
- **Очередь сообщений (Pull Message):** отправляйте следующие задачи прямо во время выполнения текущей — очередь хранится на сервере, поддерживает редактирование на месте, удаление и смену порядка через Drag-and-Drop, и автоматически запускает задачи по цепочке.
- **Умное сжатие контекста:** реальный расчёт заполнения окна (включая вложения и обрезку длинных выводов), ручное и автоматическое скользящее сжатие с сохранением истории и сводок в `temp/context`, безопасный откат при редактировании/реверте.
- **Дашборд квот и мультивалютная аналитика:** интерактивные графики (24ч / 7д / 14д), доли провайдеров и топ моделей, переключение валют (`$ USD`, `₽ RUB`, `¥ CNY`, `€ EUR`) по живому курсу FX, честный учёт нативных валют API (например, юани DeepSeek) и точные кредиты GitHub Copilot.
- **Оркестраторы и единый каталог моделей:** объединение всех подписок и API (Antigravity, Claude, Codex, Copilot, Gemini, GLM, Kimi, ZCode, DeepSeek, OpenRouter, xAI, CLIProxyAPI) в одном списке с мультиролевыми схемами оркестраторов (Planner → Worker → Reviewer → Fast).
- **Консоль аккаунтов, прокси и `sing-box`:** OAuth 2.0 + Local OAuth Helper (изолированный прокси для окна входа), лок прокси-пула по стране, Canary-проверка по реальному ответу API, DoH, IPv4, правила обхода доменов.
- **Запуск движка в один клик и полная админка без SSH:** локальный стек Docker (`lessgravity-engine` + `postgres:17-alpine`), единая брендовая иконка без белой рамки, пользователи, User API Keys, квоты, логи и аудит прямо в интерфейсе.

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

npm run package:mac    # .dmg / .zip
npm run package:win    # .exe (portable)
npm run package:linux  # AppImage + .deb
```

CI (`.github/workflows/release-desktop.yml`) проверяет типы, собирает Windows / Linux / macOS артефакты с 2-значной версией (`v2.0`, `v2.1`…), публикует GitHub Release и автоматически инициирует пересборку веб-версии внутри Docker-образа `lesgravity/lessgravity-engine`.

## Структура проекта

```text
├── assets/                   # единая векторная иконка бренда
├── build/                    # иконки (.icns / .ico / .png) с прозрачными углами
├── electron/
│   ├── main.ts               # окно, IPC, меню, автообновление и импорт
│   ├── docker-manager.ts     # локальный Docker-стек (Engine + PostgreSQL) и смена версий
│   ├── session-importer.ts   # сканер и импортёр сессий/плагинов ИИ-приложений на ПК
│   ├── updater.ts            # проверка, скачивание и переключение 2-значных версий клиента
│   ├── oauth-helper.ts       # изолированный прокси для окна OAuth
│   ├── pc-bridge-client.ts   # WebSocket-мост «сервер ↔ ПК» + локальные терминалы
│   └── preload.ts            # безопасный мост contextBridge
├── src/
│   ├── api.ts                # HTTP/WS-клиент движка, форматирование валют и FX
│   ├── version.ts            # 2-значная версия клиента и проверка MAJOR-совместимости
│   ├── App.tsx               # навигация, версии сервера/клиента, палитра команд
│   └── components/
│       ├── PluginsView.tsx                # плагины и скиллы (Claude Code + Lessgravity + GitHub)
│       ├── SettingsModal.tsx              # Harness-окно настроек + секция настроек плагинов
│       ├── DashboardView.tsx + quota/     # дашборд квот и интерактивные SVG-графики
│       ├── AccountsView.tsx + accounts/   # аккаунты, квоты, OAuth, биллинг
│       ├── ConnectScreen / GatewayView / ProxiesView / MonitorView / AdminView
│       └── workspace/                     # чат, очередь Pull Message, опросники, план, проводник, терминалы, импорт
└── scripts/                  # запуск Electron в dev-режиме, переименование CJS
```

## Ссылки

- **Движок:** [lesgravity/lessgravity-engine](https://github.com/lesgravity/lessgravity-engine) · образ [`ghcr.io/lesgravity/lessgravity-engine`](https://github.com/lesgravity/lessgravity-engine/pkgs/container/lessgravity-engine)
- **Релизы клиента:** [GitHub Releases](https://github.com/lesgravity/Lessgravity/releases)

---

Lessgravity — независимый open-source проект и не связан с Anthropic, Google, OpenAI, GitHub или DeepSeek; все торговые марки принадлежат их владельцам.
