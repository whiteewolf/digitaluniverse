# ILIEFF.ME — Digital Universe

Самостоятелен Node.js сайт без външни npm зависимости, готов за Railway.

## Първо стартиране

1. Разархивирай в **отделно GitHub repository** (не върху ShiftMaster или MotorVault).
2. В Railway създай нов Project от това repository. Start Command: `npm start`.
3. В Railway → Variables задай:
   - `ADMIN_PASSWORD`: твоя собствена **силна, уникална парола** (не я слагай в GitHub).
   - `SESSION_SECRET`: произволен дълъг таен низ, поне 32 случайни байта. Можеш да генерираш с `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`.
   - `SHIFTMASTER_URL`: например `https://shift.ilieff.me`.
   - `MOTORVAULT_URL`: **действителният** HTTPS адрес на твоя MotorVault. Без настройка бутонът умишлено е неактивен, вместо да води към измислен домейн.
   - `STATE_DIR`: `/app/storage` или директорията, на която си монтирал Railway Volume.
   - `SITE_LOCKED`: `true` (опционално, само първоначална стойност, докато няма запазен статус).
4. Добави Railway Volume, монтиран към същата директория като `STATE_DIR`, **преди** първото превключване. Иначе заключването се пази само в контейнера и може да се върне към първоначалното състояние след redeploy.
5. В Railway → Settings → Networking → Custom Domain добави **ilieff.me** и следвай точните DNS указания на Railway в Cloudflare. Не променяй DNS записите за поддомейните на другите проекти.
6. Отвори `https://ilieff.me/control`, въведи администраторската парола и избери **Публичен портал** или **Частен режим**. При частен режим само администраторът може да вижда основния сайт.

**Важно:** администраторският панел е защитен с парола, подписана HttpOnly сесия, Origin проверка за промени и ограничение на грешни опити. Не публикувай паролата и SESSION_SECRET. Ако забравиш паролата, смени `ADMIN_PASSWORD` в Railway и влез отново. При смяна на SESSION_SECRET старите сесии се инвалидизират.

## Тест локално

```bash
# Linux / macOS
ADMIN_PASSWORD='a-strong-password' SESSION_SECRET='change-this-to-a-long-random-string' npm start
# Windows PowerShell
$env:ADMIN_PASSWORD='a-strong-password'; $env:SESSION_SECRET='change-this-to-a-long-random-string'; npm start
```

Отвори `http://localhost:8080` и `http://localhost:8080/control`.

## Съдържание

- `server.js`: Node HTTP сървър, защита и API.
- `public/index.html`: началната страница.
- `public/locked.html`: екранът при заключване.
- `public/control.html`: администраторски контролен панел.
- `public/styles.css`: всички визуални ефекти и мобилен дизайн.

Няма регистрация на посетители, база със лични данни или рекламни тракери.


## v1.0.1 — поправка на бялата страница / CSS 404

Стиловете и скриптовете вече са **вградени във всяка HTML страница**. Няма нужда от отделни заявки за `/styles.css` или `/site.js`, които при някои конфигурации на Railway връщаха 404. Content-Security-Policy приема само точните хешове на вградените стилове и скриптове.

1. Разархивирай **в корена на GitHub репото**, така че `server.js`, `package.json` и папката `public/` да са на едно ниво. Не качвай ZIP файла като един файл.
2. В Railway провери, че **Root Directory** сочи към тази папка (или е празно, ако файловете са в корена).
3. Start Command: `npm start`; Railway трябва да стартира `node server.js`.
4. Redeploy и Ctrl+F5. Провери `/health` (трябва да връща `{"ok":true}`).
5. Не променяй `STATE_DIR` или Volume, за да запазиш заключването.
