# 🏠 André Barbosa - Plataforma Imobiliária

Sistema completo PWA para corretores de imóveis com painel administrativo, cadastro de imóveis com fotos e vídeos, gestão de leads e landing page pública.

## 🚀 Como Rodar

```bash
npm install
npm run dev
```

Acesse: **http://localhost:5173**

## 📱 Telas do Sistema

| Rota | Função |
|------|--------|
| `/` | Dashboard com KPIs, funil de vendas |
| `/properties` | Lista de imóveis com filtros |
| `/properties/new` | Cadastrar novo imóvel |
| `/properties/edit/:id` | Editar imóvel |
| `/properties/:id` | Detalhes do imóvel |
| `/leads` | Gestão de leads (CRM básico) |
| `/kaleb` | Assistente IA (chat simulado) |
| `/settings` | Configurações + Manual |
| `/website` | Landing page pública |
| `/login` | Tela de login do corretor |

## 🔐 Login de Teste

- **Email:** `andre@barbosa.com`
- **Senha:** `admin`

## 📸 Como Cadastrar Imóvel com Fotos e Vídeo

1. Vá em **Imóveis** → clique em **+ Novo**
2. Preencha título, tipo, preço, quartos etc.
3. Clique em **"Adicionar Fotos"** e selecione do computador
4. Cole o **link do YouTube** no campo de vídeo
5. Clique em **Salvar Imóvel**

## ✏️ Como Editar Textos e Fotos

1. Na lista de imóveis, clique no **ícone de lápis** (✏️) no card
2. Ou acesse os detalhes do imóvel e clique no **botão de editar**
3. Altere qualquer campo e clique em **Atualizar**
4. Para remover fotos: passe o mouse sobre a foto e clique na **lixeira** 🗑️
5. Para definir a capa: passe o mouse e clique no **ícone de imagem** 🖼️

## 🏷️ Como Trocar o Logo

1. Vá em **Config** (menu inferior)
2. Na seção "Identidade Visual", clique em **"Enviar Logo"**
3. Selecione a imagem do seu logo (PNG transparente recomendado)
4. Clique em **"Salvar Alterações"**
5. O logo substituirá o texto "André Barbosa" no canto superior esquerdo

## 🎨 Como Mudar a Cor do Sistema

1. Vá em **Config** → seção "Identidade Visual"
2. Clique no seletor de **Cor Primária** e escolha a cor desejada
3. Clique em **"Salvar Alterações"**

## 📞 Configurar WhatsApp e Redes Sociais

1. Vá em **Config** → seção "Identidade Visual & Contato"
2. Preencha o número de WhatsApp (formato: `5581999999999`)
3. Adicione URLs do Instagram e LinkedIn
4. **Salvar Alterações**

## 📐 Planta baixa com captura de lead

Cada imóvel pode ter uma planta baixa que só abre depois que o visitante deixa nome e WhatsApp. O contato entra na aba **Leads** com a marcação "Planta baixa" e o imóvel de origem.

- **Cadastro:** em **Imóveis** → editar → seção "Fotos e Vídeo", campo **Planta baixa** (link do PDF ou da imagem). Para remover, apague o link e salve.
- **Como a trava funciona:** o link fica na tabela `property_floor_plans`, que o visitante não consegue ler. A página pública só recebe `properties.has_floor_plan` (verdadeiro/falso). O link sai apenas pela função `request_floor_plan`, que grava o lead antes de devolvê-lo.
- **Banco:** a estrutura está em `supabase/migrations/20261115190000_floor_plan_leads.sql`. Em um banco novo, rode esse arquivo no SQL Editor do Supabase (pode ser executado mais de uma vez sem efeito colateral).
- **Código:** `src/components/FloorPlanAccess.jsx`, `src/lib/floorPlan.js` e `src/lib/floorPlanUtils.js`.
- **Testes das regras (telefone, e-mail, links):** `npm test`.

## 🎯 Leads, KPIs e Analytics (CRM)

Tudo roda sozinho; o painel só mostra e permite ajustar.

**De onde vem cada visita** — `public/sinal.js` (carregado no `index.html` e nas landing pages) envia cada página vista e cada clique de contato para `functions/api/sinal.js` (Cloudflare), que acrescenta cidade/UF/país e aparelho e grava pela função `registrar_sinal` do Supabase. O canal (Google Ads, busca orgânica, redes, WhatsApp, IA, portais, direto…) é decidido no banco por `crm_canal()`. Sem cookies de terceiros e sem guardar IP; seus aparelhos logados no painel não entram (`?interno=1` marca um aparelho, `?interno=0` desfaz).

**Lead com origem** — formulários (`registrar_lead`, `request_floor_plan`) mandam o identificador do visitante; o gatilho do banco preenche canal, campanha, primeiro toque, visitas, cidade e score. Mensagens de WhatsApp saídas do site terminam com `(cód. XXXXX)`: informe o código em **Leads → Novo lead** e a conversa fica ligada ao histórico do visitante.

**Painel** — `/leads`: KPIs (leads, sem resposta, 1ª resposta média, ações vencidas, negociação, ganhos), funil, origem, filtros, exportação CSV, detalhe com jornada no site e linha do tempo; WhatsApp/Ligar pelo painel registram o contato. `/admin/analytics`: patrocinado × orgânico, visitas por dia, canais, campanhas e custo por lead, cidades, páginas, imóveis, aparelhos, quem está acessando agora e gerador de link rastreável (UTM + QR).

**Automações (Supabase Cron + Telegram @abimoveis_leads_bot)** — aviso de lead novo (com origem), clique no WhatsApp, lead sem resposta (15 min, 1 h, 4 h, 24 h), próxima ação vencida e resumo diário às 07:30. Fila com nova tentativa (`privado.avisos`), pausa nos dias de descanso do calendário escritural (`privado.descanso`) e silêncio noturno. Ajustes em **Leads → 🔔 Automações**.

**Google Ads** — em **Automações** há um script para colar na conta (uma vez): envia custo diário por campanha e devolve ao Google os leads marcados como *Qualificado*/*Ganho* (conversões offline).

**Banco** — `supabase/migrations/20261130180000_crm_leads_analytics.sql` (+ `…180100_descanso_calendario.sql`, `…180200_rotinas_agendadas.sql`, `…180300_fechar_insercao_anonima.sql`). Só o usuário em `crm_admins` lê leads e tráfego. O calendário de descanso vai até "02/2030": `npm run gerar:descanso` gera a extensão (o Telegram avisa 180 dias antes de acabar).

**Testes** — `npm test` (regras do painel e do coletor) e `npm run test:sql` (88 verificações das migrações num Postgres local descartável).

## 🚀 Deploy na Vercel (Grátis)

```bash
# 1. Instalar Vercel CLI (uma vez)
npm i -g vercel

# 2. Fazer deploy
vercel

# 3. Aceitar as configurações padrão (Enter, Enter, Enter)

# 4. Para production
vercel --prod
```

O site ficará disponível em algo como: `https://seu-site.vercel.app`

## 📂 Estrutura do Projeto

```
real-estate-platform/
├── public/           # Arquivos estáticos (manifest, SW, profile.jpg)
├── src/
│   ├── components/   # Componentes React
│   │   ├── public/   # Landing page pública  
│   │   ├── Dashboard.jsx
│   │   ├── PropertyList.jsx
│   │   ├── PropertyForm.jsx    # Cadastro/Edição com upload de fotos
│   │   ├── PropertyDetails.jsx # Galeria, vídeo embed, PDF
│   │   ├── PropertyCard.jsx
│   │   ├── Leads.jsx           # CRM com WhatsApp/Ligar
│   │   ├── LLMAssistant.jsx    # Chat IA
│   │   ├── Settings.jsx        # Configs + Manual
│   │   ├── Login.jsx
│   │   └── Navigation.jsx
│   ├── contexts/     # Estado global (PropertyContext)
│   ├── data/         # Dados mock iniciais
│   ├── App.jsx       # Rotas
│   ├── main.jsx      # Entry point
│   └── index.css     # Estilos globais + animações
├── index.html        # PWA com manifest
├── vercel.json       # Config para deploy
└── vite.config.js
```

## ⚠️ Notas Importantes

- Os dados são salvos no **localStorage** do navegador
- Não há banco de dados backend — ideal para demonstração e uso pessoal
- Fotos são armazenadas como **base64** no localStorage (limite ~5MB total)
- Para produção com muitas fotos, considere integrar um serviço de armazenamento como Firebase Storage ou Cloudinary
