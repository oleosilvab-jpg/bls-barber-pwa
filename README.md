# BLS Barber PRO (PWA)

App web instalável para agendamento da BLS Barber PRO, usando o Supabase existente.

- Cliente: escolhe serviço, dia e horário, entra (e-mail/senha ou Google) e confirma pela RPC `submit_authenticated_booking_request_v2` (chave de idempotência + horário com fuso).
- Dono/admin: aba **Painel** com agenda (aprovar, recusar, concluir, cancelar, remarcar, WhatsApp, mapa), serviços, horários, folgas e ajustes.

## Rodar
```
npm install
npm run dev      # desenvolvimento
npm run build    # gera a pasta dist/ para publicar
```
As variáveis ficam em `.env` (URL do Supabase, chave publicável e slug da barbearia). A chave publicável pode ficar no front.

## Publicar
Qualquer hospedagem estática serve a pasta `dist/` (Vercel, Netlify, Cloudflare Pages). Depois de publicar, adicione a URL em
Supabase > Authentication > URL Configuration (Site URL e Redirect URLs), senão o login Google e os links de e-mail voltam para localhost.
