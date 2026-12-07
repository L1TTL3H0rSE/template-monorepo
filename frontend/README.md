# frontend

pnpm-workspace фронтенда.

```text
frontend/
├─ pnpm-workspace.yaml   пакеты + catalog версий
├─ tsconfig.base.json    общий strict-базис
├─ applications/
│  └─ web/               Nuxt-приложение (@starter/web)
└─ packages/
   ├─ components/        компоненты и токены (@starter/components)
   ├─ design-catalog/     движок витрины и CLI OpenDesign
   ├─ shared/            headless-состояние (@starter/shared)
   ├─ api/               транспорт и схемы (@starter/api)
   └─ eslint-config/     общие правила (@starter/eslint-config)
```

## Команды (из `frontend/`)

```bash
pnpm install          # один lock-файл на весь workspace
pnpm build:local      # сборка runtime-пакетов workspace
pnpm dev              # приложение и вкладка OpenDesign в Nuxt DevTools
pnpm app:new billing  # создать второй фронтенд и обновить lock-файл
pnpm dev --app billing
pnpm check --app billing
pnpm check:affected   # изменения относительно HEAD, базу можно задать через --base
pnpm design:dev --app billing   # автономная витрина с HMR
pnpm design:mcp --app billing   # stdio-сервер каталога для AI-клиента
pnpm design:setup --app billing # сборка и регистрация в локальном редакторе
pnpm lint
pnpm typecheck
pnpm test
```

[Как открыть проект OpenDesign и добавить новый экран](../docs/frontend/opendesign.md).

Фильтр по пакету: `pnpm --filter @starter/web <script>`.

## Два правила, которые ломают больше всего времени

**1. Пакеты экспортируют `dist`, а не `src`.** Правка в `packages/*/src`
становится видимой потребителю только после сборки пакета. После чистой
установки и после удаления `node_modules` сначала `pnpm build:local`.

**2. Версия общей зависимости живёт в `catalog:`.** В манифесте пакета пишется
`"vue": "catalog:"`. Точная версия в отдельном пакете — это будущий второй
экземпляр Vue в бандле.

## Границы пакетов

| Пакет | Знает про | НЕ знает про |
|---|---|---|
| `components` | Vue, стили, токены | HTTP, роутер, домен |
| `shared` | Vue-реактивность | стили, компоненты, Nuxt |
| `api` | HTTP, форму JSON бэкенда | Vue, домен приложения |
| `web` | всё перечисленное | — |

Нарушение границы — это не стилистика: компонент, знающий про HTTP, нельзя
показать в OpenDesign, а `shared`, знающий про стили, нельзя переиспользовать во
втором приложении.

Подробнее — [`docs/frontend/workspace.md`](../docs/frontend/workspace.md).
