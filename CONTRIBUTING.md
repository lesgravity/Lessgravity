# Руководство по участию в разработке (Contributing)

Спасибо за интерес к **Lessgravity**! Перед началом работы ознакомьтесь с [Кодексом поведения](./CODE_OF_CONDUCT.md) и правилами ниже.

## Архитектура и границы ответственности

Репозиторий **Lessgravity** — это **Desktop (Electron) + Web-клиент** для [Lessgravity Engine](https://github.com/lesgravity/lessgravity-engine):

- `src/` — React 19 + TypeScript + Tailwind CSS v4 (интерфейс, рабочее пространство, аналитика, плагины/харнессы, настройки).
- `electron/` — Electron 35 main/preload процессы (PC Bridge, импорт локальных сессий, OAuth-окно, автообновление клиента, локальный Docker-менеджер и сканер локальных LLM API).
- **Важно:** серверная бизнес-логика (роутинг моделей, квоты, прокси, песочница, агентный цикл, API-шлюз `/v1/*`) должна жить в [lessgravity-engine](https://github.com/lesgravity/lessgravity-engine), а не дублироваться в клиенте.

## Локальный запуск

Требуется **Node.js 22+**:

```bash
npm ci
npm run dev:web       # Web UI на http://127.0.0.1:5173
npm run dev           # Electron + Vite (hot reload)
```

## Обязательные проверки перед Pull Request

```bash
npm run typecheck     # Проверка типов React (tsconfig.json) и Electron (tsconfig.electron.json)
npm run build         # Полная сборка Web (dist/) и Electron (dist-electron/)
```

## Правила коммитов и PR

1. Создавайте ветку от актуального `main` (`feat/...`, `fix/...`, `refactor/...`).
2. Один PR — одна логическая задача; прикладывайте скриншоты или короткое описание сценария для UI-правок.
3. Не добавляйте в репозиторий секреты, токены, абсолютные локальные пути (`/Users/...`, `C:\Users\...`), `.DS_Store` и сборочные артефакты (`dist/`, `dist-electron/`, `release/`).
4. Версионирование отображаемой версии двухзначное (`MAJOR.MINOR`, например `2.28`), обновляется сопровождающими при релизе в `package.json` и `src/version.ts`.
5. О критических уязвимостях сообщайте приватно через **Security → Advisories → Report a vulnerability**.
