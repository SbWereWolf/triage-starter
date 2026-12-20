import { isDeepStrictEqual } from "node:util";

// Ожидания заданы независимо от реализации сервера и имитатора.
const ready = (topic) => ({
  status: "ready",
  topic,
  draft: "Спасибо за обращение. Уточним детали заявки.",
});
const invalid = { status: "invalid_input" };
const manual = { status: "manual_review", topic: null, draft: null };
const notFound = { status: "not_found" };

const cases = [
  { name: "Доставка", input: '{"text":"Когда доставка?"}', status: 200, json: ready("delivery") },
  { name: "Стоимость", input: '{"text":"Какая стоимость?"}', status: 200, json: ready("pricing") },
  { name: "Другая тема", input: '{"text":"Здравствуйте"}', status: 200, json: ready("other") },
  { name: "Пустая строка", input: '{"text":""}', status: 400, json: invalid },
  { name: "Пробельная строка", input: '{"text":"   "}', status: 400, json: invalid },
  { name: "Поле отсутствует", input: '{}', status: 400, json: invalid },
  { name: "Поле null", input: '{"text":null}', status: 400, json: invalid },
  { name: "Поле число", input: '{"text":123}', status: 400, json: invalid },
  { name: "Поле boolean", input: '{"text":false}', status: 400, json: invalid },
  { name: "Поле массив", input: '{"text":[]}', status: 400, json: invalid },
  { name: "Поле объект", input: '{"text":{}}', status: 400, json: invalid },
  { name: "Пустое тело", input: '', status: 400, json: invalid },
  { name: "Битый JSON", input: '{"text":', status: 400, json: invalid },
  { name: "Корневой null", input: 'null', status: 400, json: invalid },
  { name: "Корневой массив", input: '[]', status: 400, json: invalid },
  // 300 мс на AI + 100 мс допуска на локальный HTTP и планирование процесса.
  { name: "Таймаут AI", input: '{"text":"[timeout]"}', status: 200, json: manual, maxMs: 400 },
  { name: "Ошибка AI", input: '{"text":"[error]"}', status: 200, json: manual },
  { name: "Битый JSON от AI", input: '{"text":"[bad-json]"}', status: 200, json: manual },
  { name: "Недопустимая тема AI", input: '{"text":"[bad-topic]"}', status: 200, json: manual },
  { name: "Пустой черновик AI", input: '{"text":"[empty-draft]"}', status: 200, json: manual },
  {
    name: "Страница",
    method: "GET",
    path: "/",
    status: 200,
    html: ['<html lang="ru">', '<title>Входящие заявки</title>', '<form>', '<textarea id="message"', 'aria-live="polite"'],
  },
  { name: "Неизвестный маршрут", method: "GET", path: "/missing", status: 404, json: notFound },
  { name: "GET вместо POST", method: "GET", path: "/api/triage", status: 404, json: notFound },
  { name: "PUT вместо POST", method: "PUT", path: "/api/triage", status: 404, json: notFound },
];

async function main() {
  if (process.argv.length > 3) throw new Error("Запуск: node api-test.mjs [http://127.0.0.1:3000]");
  const base = new URL(process.argv[2] ?? "http://127.0.0.1:3000");
  if (!["http:", "https:"].includes(base.protocol) || base.pathname !== "/" || base.search || base.hash || base.username || base.password) {
    throw new Error("Укажите HTTP(S)-адрес сервера без пути, параметров и учётных данных.");
  }
  let failed = 0;
  for (const [index, test] of cases.entries()) {
    const number = `[${index + 1}/${cases.length}]`;
    const method = test.method ?? "POST";
    const path = test.path ?? "/api/triage";
    const expected = {
      status: test.status,
      contentType: test.html ? "text/html" : "application/json",
      ...(test.html ? { htmlIncludes: test.html } : { body: test.json }),
      ...(test.maxMs ? { maxMs: test.maxMs } : {}),
    };
    let actual;
    const started = performance.now();
    try {
      const response = await fetch(new URL(path, base), {
        method,
        redirect: "manual",
        ...(test.input !== undefined ? { headers: { "Content-Type": "application/json" }, body: test.input } : {}),
        signal: AbortSignal.timeout(3000),
      });
      const raw = await response.text();
      const elapsedMs = performance.now() - started;
      const contentType = (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
      actual = { status: response.status, contentType, elapsedMs: Number(elapsedMs.toFixed(3)), body: raw };
      let bodyMatches;
      if (test.html) {
        actual.missingHtml = test.html.filter((part) => !raw.includes(part));
        bodyMatches = actual.missingHtml.length === 0;
      } else {
        try {
          actual.body = JSON.parse(raw);
          bodyMatches = isDeepStrictEqual(actual.body, test.json);
        } catch {
          bodyMatches = false;
        }
      }
      if (response.status === expected.status && contentType === expected.contentType && bodyMatches && (!test.maxMs || elapsedMs <= test.maxMs)) {
        console.log(`${number} OK: ${test.name} (${actual.elapsedMs} мс)`);
        continue;
      }
    } catch (error) {
      actual = { error: error.message, cause: error.cause?.message, elapsedMs: Number((performance.now() - started).toFixed(3)) };
    }
    failed += 1;
    console.error(`${number} FAIL: ${test.name}\nЗапрос: ${method} ${path}; тело: ${test.input === undefined ? "<нет>" : JSON.stringify(test.input)}\nОжидалось: ${JSON.stringify(expected)}\nПолучено: ${JSON.stringify(actual)}\n`);
  }
  console.log(`Всего: ${cases.length}; успешно: ${cases.length - failed}; с ошибкой: ${failed}.`);
  process.exitCode = failed === 0 ? 0 : 1;
}

main().catch((error) => {
  console.error(`Не удалось выполнить тесты: ${error.message}`);
  process.exitCode = 1;
});
