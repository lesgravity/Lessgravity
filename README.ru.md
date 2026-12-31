<p align="center">
  <a href="https://github.com/lesgravity/Lessgravity">
    <img src="assets/icon.png" alt="Lessgravity" width="124">
  </a>
</p>

<h1 align="center">Lessgravity</h1>

<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/Language-English-1F2937?style=for-the-badge" alt="English" /></a>
  <a href="./README.ru.md"><img src="https://img.shields.io/badge/Язык-Русский-7C3AED?style=for-the-badge" alt="Русский" /></a>
</p>

<p align="center">
  Кросс-ИИ агентский харнесс и оболочка (Desktop &amp; Web): встроенный <strong>Vanilla</strong> + подключаемые харнессы (<strong>Claude Code · Codex · OpenCode · Gemini CLI</strong>),<br>
  изолированные песочницы, MCP-серверы, мультивалютные квоты, граф-оркестраторы и полный контроль над <a href="https://github.com/lesgravity/lessgravity-engine">Lessgravity Engine</a> — без SSH.
</p>

<p align="center">
  <a href="https://github.com/lesgravity/Lessgravity/actions/workflows/release-desktop.yml"><img alt="Desktop release" src="https://img.shields.io/github/actions/workflow/status/lesgravity/Lessgravity/release-desktop.yml?style=flat-square&branch=main&label=desktop%20build&labelColor=0e0e12&color=27272e" /></a>
  <a href="https://github.com/lesgravity/Lessgravity/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/lesgravity/Lessgravity?style=flat-square&labelColor=0e0e12&color=27272e" /></a>
  <img alt="Electron" src="https://img.shields.io/badge/electron-35-27272e?style=flat-square&labelColor=0e0e12&logo=electron&logoColor=white" />
  <img alt="React" src="https://img.shields.io/badge/react-19-27272e?style=flat-square&labelColor=0e0e12&logo=react&logoColor=white" />
  <img alt="TypeScript" src="https://img.shields.io/badge/typescript-5.8-27272e?style=flat-square&labelColor=0e0e12&logo=typescript&logoColor=white" />
  <a href="https://github.com/lesgravity/lessgravity-engine"><img alt="Engine" src="https://img.shields.io/badge/engine-lessgravity--engine-27272e?style=flat-square&labelColor=0e0e12&logo=docker&logoColor=white" /></a>
  <a href="./LICENSE"><img alt="License" src="https://img.shields.io/badge/license-MIT-27272e?style=flat-square&labelColor=0e0e12" /></a>
</p>

<p align="center">
  <a href="#обзор-интерфейса">Обзор</a> ·
  <a href="#возможности">Возможности</a> ·
  <a href="#быстрый-старт">Быстрый старт</a> ·
  <a href="#подключение-к-движку">Подключение</a> ·
  <a href="#сборка-и-релизы">Сборка и релизы</a> ·
  <a href="#структура-проекта">Структура</a> ·
  <a href="./CONTRIBUTING.md">Участие</a> ·
  <a href="#лицензия">Лицензия</a>
</p>

---

**Lessgravity** — кросс-ИИ харнесс (десктопное Electron- и веб-приложение) для работы с ИИ-агентами, подписками, локальными LLM, API-ключами, подключаемыми CLI-харнессами, MCP-серверами и изолированными песочницами. Сам агент, единый API-шлюз, пулы аккаунтов, прокси, очереди сообщений и файлы живут в **[Lessgravity Engine](https://github.com/lesgravity/lessgravity-engine)** (Docker + PostgreSQL на вашем ПК или VPS) — поэтому задачи продолжают выполняться 24/7, даже если вы закроете клиент или выключите компьютер.

## Обзор интерфейса

<p align="center">
  <img src="assets/demo/01-workspace-harnesses-git.gif" alt="Lessgravity Workspace — 5 CLI-харнессов, субагенты и развёрнутый Git Diff" width="100%" />
  <br>
  <sub><strong>Рабочее пространство и 5 CLI-харнессов:</strong> Vanilla, Claude Code, Codex, OpenCode и Gemini CLI · Параллельные субагенты · Трекер плана · Развёрнутый Git Diff</sub>
</p>

<table>
  <tr>
    <td align="center" width="50%">
      <img src="assets/demo/02-accounts-local-llm.gif" alt="Все ИИ-подписки, API-балансы и Local Ollama" width="100%" />
      <br>
      <sub><strong>Все ИИ-аккаунты и локальные LLM</strong> — подписки OAuth, балансы API и Local Ollama в 1 клик</sub>
    </td>
    <td align="center" width="50%">
      <img src="assets/demo/03-visual-orchestrator.gif" alt="Визуальный граф-оркестратор моделей и API-шлюз" width="100%" />
      <br>
      <sub><strong>Визуальный граф-оркестратор</strong> — маршрутизация моделей, балансировка квот и авто-failover</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="assets/demo/04-vpn-plugins-mcp.gif" alt="Встроенный sing-box VPN, плагины и MCP-серверы" width="100%" />
      <br>
      <sub><strong>sing-box VPN, плагины и MCP</strong> — 1 IP на провайдера, нативные плагины и standalone MCP-серверы</sub>
    </td>
    <td align="center" width="50%">
      <img src="assets/demo/05-quotas-analytics.gif" alt="Дашборд живых квот и мультивалютной аналитики" width="100%" />
      <br>
      <sub><strong>Живые квоты и аналитика</strong> — контроль лимитов в реальном времени, графики токенов и расходы</sub>
    </td>
  </tr>
</table>

## Возможности

- **Монолитный интерфейс (RAL 9017 Traffic Black):** единая строгая тёмная палитра с объёмными поверхностями, кинетической физикой нажатий/переходов (`src/motion.ts`), монохромной телеметрией, живыми футерами сообщений и фирменным знаком Tensegrity-L — без лишнего визуального и текстового шума.
- **Платформа харнессов в чате:** используйте Lessgravity как основной агентский харнесс на встроенном **Vanilla** (по умолчанию) или переключайтесь прямо возле селектора моделей на **Claude Code**, **OpenAI Codex**, **OpenCode**, **Gemini CLI** (в изолированной песочнице Engine или локально на ПК через PC Bridge) с автоподключением [lessgravity-harness-plugin](https://github.com/lesgravity/lessgravity-harness-plugin). Все харнессы работают через единый шлюз и роутинг моделей движка.
- **Рабочее пространство агента, субагенты и быстрый поиск:** проекты и сессии, живой таймлайн шагов с отображением намерений/размышлений и стриминг-превью, восстановление `liveRun` после перезапуска, трекер плана, интерактивные опросники (`session_ask_user`), шаблоны промптов, субагенты с выбором модели, мини-чатами, полнотекстовым поиском/сортировкой и совместной работой, очередь *Pull Message* с Drag-and-Drop, а также мгновенная оконная навигация по истории больших чатов.
- **Песочница, Git, предпросмотр и терминалы:** общие песочницы проектов с нативным read-only монтированием вложений (`/lg-temp`), встроенная мульти-репозиторная панель Git (песочница + ПК с подсчётом diff), нативный предпросмотр изображений/медиа/кода, системный Drag-and-Drop файлов из песочницы и постоянные ANSI мульти-терминалы (песочница, локальный ПК с отслеживанием фоновых задач и SSH).
- **Несколько ПК и свои настройки:** PC Bridge подключает любое число компьютеров к одному аккаунту, агент видит их список, выбирает нужный и знает, с какого ПК пришёл запрос. Папка проекта — локальная настройка конкретного ПК (пусто = личная память программы). Личные настройки хранятся на сервере и одинаковы в приложении и в браузере; серверные параметры вынесены в раздел «Админка». Веб-версия адаптирована под телефоны.
- **Плагины, standalone MCP и харнессы:** единый раздел для нативных плагинов Lessgravity (`lessgravity-plugin.json`), независимых MCP-серверов и контейнеров установленных харнессов со своими нативными плагинами. Автоматическая подгрузка иконок из GitHub, теги/возможности, сортировка поиска (`звёзды / обновление / релевантность / форки`), пагинация и встроенный редактор конфигурации.
- **Локальные LLM в 1 клик:** автообнаружение запущенных локальных API (`Ollama`, `LM Studio`, `vLLM`, `llama.cpp` и др.) одновременно на хосте движка и на компьютере пользователя.
- **Импорт сессий и проектов с ПК:** перенос диалогов и файлов (с копированием рабочих папок в изолированное хранилище) из Claude Code, ZCode, GitHub Copilot, Antigravity IDE, OpenAI Codex CLI и Gemini CLI с дедупликацией.
- **Дашборд квот и мультивалютная аналитика:** компактная inline-статистика аккаунтов, живые квоты (5ч + неделя), балансы, расходы 24ч / 7д / 14д, переключение валют (`$ USD`, `₽ RUB`, `¥ CNY`, `€ EUR`) по живому FX-курсу, учёт кэша промптов и точных кредитов GitHub Copilot.
- **Граф-оркестраторы и единый каталог моделей:** объединение всех подписок, API и локальных моделей (Antigravity, Claude, Codex, Copilot, Gemini, GLM, Kimi, ZCode, DeepSeek, OpenRouter, xAI, Ollama/Local) с визуальным графом оркестрации (Planner → Worker → Reviewer → Fast).
- **Аккаунты, мульти-токены и прокси (`sing-box` / `xray`):** внешний OAuth 2.0, пользовательские API-ключи с несколькими токенами, сроком действия и лимитами токенов, строгая изоляция «1 выходной IP на сервис», управление HWID подписок (`x-hwid`), закрепление по стране, Canary-проверка, DoH и правила обхода.
- **Обновления и управление сервером без SSH:** 2-значные версии (`2.49`…), однократная загрузка и in-place обновление клиента, запуск локального Docker-стека (с хранением данных в хост-папке AppData) и самообновление сервера с автооткатом прямо из настроек (`⌘,`).

## Быстрый старт

Нужны **Node.js 22+** и (для локального движка) **Docker Desktop**.

```bash
git clone https://github.com/lesgravity/Lessgravity.git
cd Lessgravity
npm ci

npm run dev:web       # только веб-интерфейс: http://127.0.0.1:5173
npm run dev           # десктоп-приложение Electron + Vite
```

## Подключение к движку

| Сценарий | Что нужно |
| --- | --- |
| **Локальный Docker** | Docker Desktop запущен → в клиенте «Запустить локально в Docker»; контейнер, PostgreSQL, `.env` и админ-доступ создаются автоматически |
| **Свой сервер (VPS)** | URL движка (`http://host:8787`) + `LESSGRAVITY_ADMIN_KEY` из `.env` на сервере |
| **Ограниченный доступ** | URL + User API Key (`lg_usr_...`) с персональными квотами и личными аккаунтами |

Поднять движок вручную: см. [lessgravity-engine → Быстрый старт](https://github.com/lesgravity/lessgravity-engine/blob/main/README.ru.md#быстрый-старт).

## Сборка и релизы

```bash
npm run typecheck      # проверка типов React + Electron
npm run build          # vite (web) + tsc (electron) -> dist/, dist-electron/

npm run package:mac    # .dmg / .zip (Apple Silicon, arm64)
npm run package:win    # .exe (portable)
npm run package:linux  # AppImage + .deb
```

CI (`.github/workflows/release-desktop.yml`) проверяет типы, собирает артефакты Windows / Linux / macOS с 2-значной версией (`v2.49`…), публикует GitHub Release и запускает пересборку встроенного Web UI в Docker-образе `lesgravity/lessgravity-engine`.

> **Для macOS:** релизные сборки на GitHub подписаны ad-hoc без платной Apple Developer Notarization. Если при первом запуске скачанного `.dmg`/`.zip` macOS Gatekeeper сообщает, что приложение повреждено или не проверено, снимите карантин браузера после копирования `Lessgravity.app` в `/Applications`:
> ```bash
> /usr/bin/xattr -cr /Applications/Lessgravity.app
> ```

## Структура проекта

```text
├── assets/                   # фирменная иконка Tensegrity-L (icon.png) и демо-GIF для README (demo/)
├── build/                    # иконки пакетов (.icns / .ico / .png)
├── electron/
│   ├── main.ts               # окно, IPC, меню, нативный Drag-and-Drop, автообновление
│   ├── docker-manager.ts     # локальный Docker-стек (Engine + PostgreSQL) и очистка образов
│   ├── pc-bridge-client.ts   # WebSocket-мост «сервер ↔ ПК», терминалы и запуск харнессов на ПК
│   ├── pc-file-tools.ts      # токен-эффективные файловые операции на ПК
│   ├── local-api-scanner.ts  # автообнаружение локальных LLM API на ПК пользователя
│   ├── session-importer.ts   # сканер и импортёр сессий/проектов сторонних ИИ-клиентов
│   ├── updater.ts            # проверка и безопасное обновление Desktop-клиента
│   ├── oauth-helper.ts       # локальный OAuth callback-сервер для системного браузера
│   ├── plugin-runtime.ts     # загрузка и хранение desktop-ассетов плагинов
│   └── preload.ts            # безопасный contextBridge
├── src/
│   ├── api.ts                # HTTP/WS-клиент движка и форматирование валют
│   ├── motion.ts             # движок тактильных анимаций и откликов интерфейса
│   ├── version.ts            # 2-значная версия клиента и проверка MAJOR-совместимости
│   ├── App.tsx               # навигация, автообновления, палитра команд
│   └── components/
│       ├── PluginsView.tsx               # Vanilla + контейнеры харнессов, standalone MCP, поиск/сортировка
│       ├── SettingsModal.tsx             # единое окно настроек и динамические формы плагинов
│       ├── DashboardView.tsx + quota/    # дашборд квот и монохромные графики
│       ├── AccountsView.tsx + accounts/  # аккаунты, inline-статистика, локальные API, OAuth, квоты
│       ├── GatewayView.tsx + orchestrator/ # AI-шлюз, мульти-токены, сниппеты и граф-оркестратор
│       ├── ConnectScreen / ProxiesView / MonitorView / AdminView
│       └── workspace/                    # чат, селектор харнессов, Git, шаблоны, очередь, терминалы, субагенты, песочница
└── scripts/                  # запуск Electron и упаковка релизов
```

## Ссылки и сообщество

- **Серверное ядро:** [lesgravity/lessgravity-engine](https://github.com/lesgravity/lessgravity-engine) · образ [`ghcr.io/lesgravity/lessgravity-engine`](https://github.com/lesgravity/lessgravity-engine/pkgs/container/lessgravity-engine)
- **Плагин интеграции для харнессов:** [lesgravity/lessgravity-harness-plugin](https://github.com/lesgravity/lessgravity-harness-plugin)
- **Обязательный плагин Antigravity (ставится автоматически):** [lesgravity/antigravity-fix](https://github.com/lesgravity/antigravity-fix)
- **Telegram-бот (плагин сервера):** [lesgravity/lessgravity-tg-bot](https://github.com/lesgravity/lessgravity-tg-bot)
- **Скиллы для создания плагинов:** [lesgravity/lessgravity-plugin-skills](https://github.com/lesgravity/lessgravity-plugin-skills)
- **Релизы клиента:** [GitHub Releases](https://github.com/lesgravity/Lessgravity/releases)
- **Участие и правила:** [CONTRIBUTING.md](./CONTRIBUTING.md) · [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md) · [Security Policy](https://github.com/lesgravity/.github/blob/main/SECURITY.md)

## Лицензия

[MIT](./LICENSE).

---

Lessgravity — независимый open-source проект и не связан с Anthropic, Google, OpenAI, GitHub или DeepSeek; все торговые марки принадлежат их владельцам.
