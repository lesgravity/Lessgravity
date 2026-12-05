<p align="center">
  <a href="https://github.com/lesgravity/Lessgravity">
    <img src="assets/logo.svg" alt="Lessgravity" width="112">
  </a>
</p>

<h1 align="center">Lessgravity</h1>

<p align="center">
  Кросс-ИИ агентная оболочка: рабочие пространства, изолированные песочницы, плагины и скиллы,<br>
  телеметрия квот, оркестраторы моделей и полный контроль над <a href="https://github.com/lesgravity/lessgravity-engine">Lessgravity Engine</a> — без SSH.
</p>

<p align="center">
  <a href="https://github.com/lesgravity/Lessgravity/actions/workflows/release-desktop.yml"><img alt="Desktop release" src="https://img.shields.io/github/actions/workflow/status/lesgravity/Lessgravity/release-desktop.yml?style=flat-square&branch=main&label=desktop%20build" /></a>
  <a href="https://github.com/lesgravity/Lessgravity/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/lesgravity/Lessgravity?style=flat-square&color=7c3aed" /></a>
  <img alt="Electron" src="https://img.shields.io/badge/electron-35-47848f?style=flat-square&logo=electron&logoColor=white" />
  <img alt="React" src="https://img.shields.io/badge/react-19-61dafb?style=flat-square&logo=react&logoColor=black" />
  <img alt="TypeScript" src="https://img.shields.io/badge/typescript-5.8-3178c6?style=flat-square&logo=typescript&logoColor=white" />
  <a href="https://github.com/lesgravity/lessgravity-engine"><img alt="Engine" src="https://img.shields.io/badge/engine-lessgravity--engine-2496ed?style=flat-square&logo=docker&logoColor=white" /></a>
  <a href="./LICENSE"><img alt="License" src="https://img.shields.io/badge/license-MIT-0b7285?style=flat-square" /></a>
</p>

<p align="center">
  <a href="#возможности">Возможности</a> ·
  <a href="#быстрый-старт">Быстрый старт</a> ·
  <a href="#подключение-к-движку">Подключение</a> ·
  <a href="#сборка-и-релизы">Сборка и релизы</a> ·
  <a href="#структура-проекта">Структура</a> ·
  <a href="#лицензия">Лицензия</a>
</p>

---

**Lessgravity** — десктопное (Electron) и веб-приложение для работы с ИИ-агентами, подписками, API-ключами, плагинами и изолированными песочницами. Сам агент, пулы аккаунтов, очереди сообщений и файлы живут в **Lessgravity Engine** (Docker + PostgreSQL на вашем ПК или на удалённом сервере) — поэтому задачи продолжают выполняться, даже если вы закроете приложение или выключите компьютер.

## Возможности

- **Рабочее пространство агента:** проекты и сессии, живой таймлайн шагов и размышлений, трекер плана выполнения, интерактивные опросники с вариантами выбора (`session_ask_user`), кнопка «Продолжить» после остановок и встроенное улучшение промптов.
- **Импорт сессий и проектов с ПК:** автоматическое обнаружение и перенос диалогов и проектов из Claude Code, ZCode, GitHub Copilot (VS Code и CLI), Antigravity IDE, OpenAI Codex CLI и Gemini CLI с дедупликацией.
- **Мульти-терминалы и строгая изоляция песочницы:** агент удерживает несколько постоянных терминалов в рамках сессии (изолированные на сервере или локальные на ПК через PC Bridge), сохраняя `cwd`/окружение и сжимая вывод для экономии токенов.
- **Плагины и скиллы (совместимость с Claude Code):** раздел «Плагины» слева снизу — поддержка формата Lessgravity и Claude Code (`.claude-plugin/plugin.json`, `SKILL.md`, `commands/*.md`, `agents/*.md`, `.mcp.json`, `hooks/hooks.json`), поиск и установка с GitHub, разделение на локальные (только на ПК пользователя) и общие серверные плагины.
- **Настройки в стиле Harness:** единое окно настроек (`⌘,`) с поиском по разделам и динамическими вкладками параметров для каждого установленного плагина (`settingsSchema`).
- **Обновление версий и самообновление:** 2-значные версии (`2.0`, `2.1`…), in-place обновление Desktop-приложения с живым прогресс-баром и перезапуском, запуск самообновления Docker-сервера с автооткатом прямо из настроек.
- **Очередь сообщений (Pull Message):** отправляйте следующие задачи прямо во время выполнения текущей — серверная очередь поддерживает редактирование, удаление, Drag-and-Drop сортировку и автозапуск по цепочке.
- **Умное сжатие контекста:** точный расчёт заполнения окна (с учётом вложений и обрезки длинных выводов), ручное и автоматическое скользящее сжатие с сохранением сводок в `temp/context`.
- **Дашборд квот и мультивалютная аналитика:** интерактивные графики (24ч / 7д / 14д), доли провайдеров и топ моделей, глобальное переключение валют (`$ USD`, `₽ RUB`, `¥ CNY`, `€ EUR`) по живому курсу FX, учёт кэша промптов и точные кредиты GitHub Copilot.
- **Оркестраторы и единый каталог моделей:** объединение всех подписок и API (Antigravity, Claude, Codex, Copilot, Gemini, GLM, Kimi, ZCode, DeepSeek, OpenRouter, xAI, CLIProxyAPI) в одном списке с мультиролевыми оркестраторами (Planner → Worker → Reviewer → Fast).
- **Консоль аккаунтов, прокси и `sing-box`:** OAuth 2.0 + Local OAuth Helper (изолированный прокси для окна входа), лок прокси-пула по стране, Canary-проверка по реальному ответу API, DoH, IPv4, правила обхода доменов.
- **Запуск движка в один клик и полная админка без SSH:** локальный стек Docker (`lessgravity-engine` + `postgres:17-alpine`), единая плашка «Клиент + PC Bridge», пользователи, User API Keys, квоты, логи и аудит прямо в интерфейсе.

## Быстрый старт

Нужны Node.js 22+ и (для локального движка) Docker Desktop.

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
| **Локальный Docker** | Docker Desktop запущен → в клиенте «Запустить локально в Docker»; контейнер, PostgreSQL, `.env` и админ-доступ создаются автоматически |
| **Свой сервер** | URL движка (`http://host:8787`) + `LESSGRAVITY_ADMIN_KEY` из `.env` на сервере |
| **Ограниченный доступ** | URL + User API Key (`lg_usr_...`) с личными аккаунтами и квотами |

Поднять движок вручную: см. [lessgravity-engine → Быстрый старт](https://github.com/lesgravity/lessgravity-engine#быстрый-старт).

## Сборка и релизы

```bash
npm run build          # vite (web) + tsc (electron) -> dist/, dist-electron/
npm run typecheck      # проверка типов обоих таргетов

npm run package:mac    # .dmg / .zip (2-значная версия)
npm run package:win    # .exe (portable)
npm run package:linux  # AppImage + .deb
```

CI (`.github/workflows/release-desktop.yml`) проверяет типы, собирает Windows / Linux / macOS артефакты с 2-значной версией (`v2.0`, `v2.1`…), публикует GitHub Release и автоматически инициирует пересборку веб-версии внутри Docker-образа `lesgravity/lessgravity-engine`.

## Структура проекта

```text
├── assets/                   # единая векторная иконка бренда
├── build/                    # иконки (.icns / .ico / .png)
├── electron/
│   ├── main.ts               # окно, IPC, меню, автообновление и импорт
│   ├── docker-manager.ts     # локальный Docker-стек (Engine + PostgreSQL) и смена версий
│   ├── session-importer.ts   # сканер и импортёр сессий/плагинов ИИ-приложений на ПК
│   ├── updater.ts            # проверка, in-place обновление и переключение версий клиента
│   ├── oauth-helper.ts       # изолированный прокси для окна OAuth
│   ├── pc-bridge-client.ts   # WebSocket-мост «сервер ↔ ПК» + локальные терминалы
│   └── preload.ts            # безопасный мост contextBridge
├── src/
│   ├── api.ts                # HTTP/WS-клиент движка, форматирование валют и FX
│   ├── local-plugins.ts      # локальные плагины на ПК и поиск по GitHub
│   ├── version.ts            # 2-значная версия клиента и проверка совместимости
│   ├── App.tsx               # навигация, обновления, палитра команд
│   └── components/
│       ├── PluginsView.tsx                # плагины и скиллы (Claude Code + Lessgravity + GitHub)
│       ├── SettingsModal.tsx              # Harness-окно настроек + секция настроек плагинов
│       ├── DashboardView.tsx + quota/     # дашборд квот и интерактивные SVG-графики
│       ├── AccountsView.tsx + accounts/   # аккаунты, квоты, OAuth, биллинг
│       ├── ConnectScreen / GatewayView / ProxiesView / MonitorView / AdminView
│       └── workspace/                     # чат, очередь Pull Message, опросники, план, проводник, терминалы, импорт
└── scripts/                  # запуск Electron, сборка 2-значных пакетов, переименование CJS
```

## Ссылки

- **Движок:** [lesgravity/lessgravity-engine](https://github.com/lesgravity/lessgravity-engine) · образ [`ghcr.io/lesgravity/lessgravity-engine`](https://github.com/lesgravity/lessgravity-engine/pkgs/container/lessgravity-engine)
- **Релизы клиента:** [GitHub Releases](https://github.com/lesgravity/Lessgravity/releases)

## Лицензия

[MIT](./LICENSE).

---

Lessgravity — независимый open-source проект и не связан с Anthropic, Google, OpenAI, GitHub или DeepSeek; все торговые марки принадлежат их владельцам.
