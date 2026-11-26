import { connection } from "next/server";
import { yandexButtonConfig } from "@/lib/yandex";

/*
  Вспомогательная страница для официальной кнопки Яндекс ID: Яндекс открывает её во всплывающем окне
  с токеном в адресе, скрипт Яндекса передаёт токен странице с кнопкой и закрывает окно.
  Видна доли секунды, поэтому без оформления. Адрес прописан в приложении Яндекса как Redirect URI.
*/
const SDK = "https://yastatic.net/s3/passport-sdk/autofill/v1/sdk-suggest-token-with-polyfills-latest.js";

export async function GET() {
  await connection(); // ключи читаются при запросе, а не при сборке
  const config = yandexButtonConfig();
  if (!config) return new Response("Not found", { status: 404 });
  const html = `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Вход через Яндекс ID</title>
<style>body{margin:0;display:grid;place-items:center;min-height:100vh;background:#02010a;color:#c4b5e8;font:15px system-ui,sans-serif}</style>
<script src="${SDK}"></script>
</head>
<body>
<p>Входим…</p>
<script>window.YaSendSuggestToken(${JSON.stringify(config.origin)}, {});</script>
</body>
</html>`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}
