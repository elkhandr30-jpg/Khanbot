# Retro Messenger (uso familiar)

App web empaquetada como APK con Capacitor. Backend: Supabase.
Incluye login, contactos con estado en línea, mensaje personal, chat en tiempo real y zumbido (vibración + sacudida + sonido).

## 1. Supabase
1. Crea un proyecto en supabase.com.
2. SQL Editor → pega `supabase/schema.sql` → Run.
3. Authentication → Providers → Email → desactiva "Confirm email" (más cómodo para la familia).
4. Project Settings → API: copia **Project URL** y **anon key**.

## 2. Compilar con GitHub (sin instalar nada)
1. Sube esta carpeta a un repo nuevo de GitHub (rama `main`).
2. (Opcional, ya vienen tus claves por defecto en el workflow) Settings → Secrets and variables → Actions → crea:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
3. Pestaña Actions → "Build APK" → Run workflow.
4. Al terminar, descarga el artefacto `retro-messenger-apk` → `app-debug.apk` e instálalo en los teléfonos.

## 3. Compilar con Android Studio
```bash
cp .env.example .env      # rellena tus claves
npm install
npm run build
npx cap add android
npx cap sync android
npx cap open android      # Run ▶ o Build > Build APK
```

## Sonidos
Pon tus mp3 en `public/sounds/` (`nudge.mp3`, `message.mp3`, `online.mp3`). Si faltan, suenan pitidos de respaldo.

## Límites
- El zumbido y los avisos funcionan con la app abierta. Con la app cerrada hacen falta notificaciones push (Firebase + Edge Function).
- La lista de contactos muestra a todos los que creen cuenta (pensado para familia). Usa un proyecto Supabase privado y no compartas la URL.
