# Комментарии OpenDesign

Сервис хранит треды для опубликованных ревизий витрины и замечания из режима
обратной связи приложения. Он использует собственную SQLite и каталог PNG.
Один процесс работает с одним постоянным каталогом. При запуске сервис
применяет встроенные SQL-миграции.

## Запуск и проверка в двух браузерах

Нужны Go 1.25, Caddy 2 и статический экспорт витрины. Чтобы включить
комментарии, из `frontend/` передайте переменную процессу экспорта:

```powershell
$env:DESIGN_FEEDBACK_ENABLED = 'true'
pnpm design:export
```

Экспорт сохраняется в `frontend/dist/design/`. Флаг включает обращение
браузера к `/design-feedback/v1` на origin каталога.
Размещайте такой экспорт только за прокси, который проверяет доступ к API.
Секрет прокси и флаг работают независимо. Пример запуска из
`design-feedback/` в PowerShell:

```powershell
$env:DESIGN_FEEDBACK_ADDR = '127.0.0.1:8787'
$env:DESIGN_FEEDBACK_ORIGIN = 'http://127.0.0.1:8080'
$env:DESIGN_FEEDBACK_DATA_DIR = Join-Path (Get-Location) 'data'
$env:DESIGN_FEEDBACK_TOKEN = [Convert]::ToHexString([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
$env:DESIGN_FEEDBACK_CATALOG_DIR = 'C:/path/to/export'
$env:DESIGN_FEEDBACK_REVIEWER = 'reviewer'
$env:DESIGN_FEEDBACK_PASSWORD_HASH = caddy hash-password
Start-Process pwsh -WindowStyle Hidden -ArgumentList '-NoProfile', '-Command', 'go run .'
caddy run --config Caddyfile.example --adapter caddyfile
```

`caddy hash-password` запросит пароль рецензента. Откройте один и тот же
`http://127.0.0.1:8080/rev/<revision>/` в двух браузерах или независимых
профилях. Добавьте тред со снимком в первом браузере. Откройте тред во втором,
ответьте и смените статус. Перезапустите Go-процесс с тем же каталогом данных и
проверьте тред, статус и снимок повторно.

Для запуска на сервере соберите `go build -o design-feedback .`, передайте
переменные из `.env.example` через менеджер процесса и смонтируйте постоянный
том в `DESIGN_FEEDBACK_DATA_DIR`. Оставьте внутренний адрес приватным.
Перед проксированием всех запросов под `/design-feedback/v1/`, включая
изображения, проверяйте доступ пользователя. Прокси перезаписывает
`X-Design-Feedback-Token` своим секретом после проверки. Имя автора в треде
используется как подпись. Пользователи, допущенные к одному экземпляру
сервиса, имеют общий доступ к его тредам.

Адрес витрины и адрес API для браузера должны иметь совпадающий origin.
Production-прокси обслуживает HTTPS и передаёт исходные `Origin` и
`Sec-Fetch-Site`. Сервис отклоняет мутации с другим `Origin`, а также с
`Sec-Fetch-Site: cross-site` или `same-site`. При POST и PATCH передавайте
точный `Origin` даже из CLI. API устанавливает
`Cache-Control: private, no-store`. Сохраните этот заголовок на прокси и
исключите API из CDN-кэша.

## HTTP-контракт

Все пути указаны относительно `/design-feedback/v1`.

| Метод и путь | Вход | Успешный ответ |
|---|---|---|
| `GET /threads?revision=<revision>` | Опциональные фильтры `frame` и `state` | `200`, массив тредов. В пустом результате `[]` |
| `GET /threads/{id}` | ID треда | `200`, тред |
| `POST /threads` | `author`, `text`, `context`, опциональный PNG | `201`, созданный тред |
| `POST /threads/{id}/comments` | `author`, `text`, опциональный PNG | `201`, созданный комментарий |
| `PATCH /threads/{id}` | `{"status":"open"}`, `in-progress` или `resolved` | `200`, обновлённый тред |
| `GET /attachments/{id}` | ID вложения | `200`, `image/png` |

Тред содержит `id`, `status`, `context`, `createdAt` и массив `comments`.
Комментарий содержит `id`, `author`, `text`, `createdAt` и
`attachmentId`, если снимок приложен.

В `context` обязательны `showcaseRevision`, `frame`, `side` (`html`
или `vue`) и `viewport` с положительными целыми `width` и `height`.
Остальные поля можно добавить при наличии данных:
`url`, `appBuildId`, `screen`, `state`, `element`, `selector`, `fixture`,
`mode`, `point` с нормализованными координатами `x` и `y` от 0 до 1.

POST без снимка принимает `application/json`. Со снимком передавайте
`multipart/form-data`, где `payload` содержит JSON, а `screenshot` —
`image/png`. Максимальный размер JSON — 32 КиБ, PNG — 5 МиБ. Сервис
разрешает снимки до 4096 пикселей по каждой оси и 8 млн пикселей суммарно,
проверяет декодирование и сохраняет пиксели без исходных PNG-метаданных.

POST требует `Idempotency-Key`. Сохраняйте один ключ на одну отправку до
получения ответа, включая повтор после сетевой ошибки. Повтор с прежними
данными возвращает тело исходного ответа. Повтор того же ключа с другими
данными даёт `409`. Ключ для создания треда уникален в экземпляре сервиса,
ключ ответа уникален внутри треда. Для ключа подходит UUID.

Ошибки API возвращают JSON `{"error":"сообщение"}`. Основные коды —
`400` для неверного ввода, `401` при отсутствии доступа, `403` для
чужого Origin, `404` для отсутствующей записи, `409` при конфликте ключа,
`413` при превышении лимита и `500` при ошибке хранилища. Черновик
остаётся у клиента, пока он не получил успешный ответ.

## Резервная копия и перенос данных

Остановите процесс штатно, затем сохраните весь
`DESIGN_FEEDBACK_DATA_DIR` вместе с `feedback.sqlite` и `attachments/`.
Для восстановления распакуйте копию в отдельный каталог, укажите его
в `DESIGN_FEEDBACK_DATA_DIR` и запустите сервис. Сохранены треды, ключи
повторных отправок и связи с PNG. Секреты и настройки прокси хранятся
отдельно. Для переноса на другую реализацию можно выгрузить таблицы через
`sqlite3 feedback.sqlite .dump`, сохранив рядом каталог вложений.

После аварийного прерывания может остаться PNG без записи в SQLite.
HTTP выдаёт только файлы, на которые указывают комментарии. При очистке
архива сверяйте имена с `SELECT attachment_id FROM comments WHERE
attachment_id IS NOT NULL` при остановленном процессе.

## Проверки

```bash
go build ./...
go vet ./...
go test ./...
node ../scripts/lint-go.mts
```
