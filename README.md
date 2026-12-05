# Garagem Finance

Sistema financeiro mobile-first para controle de caixa do lava-jato **Garagem Federal**.

## Funcionalidades

- **Iniciar/Finalizar Dia** — controle diário do caixa com valor inicial e relatório completo
- **Entradas** — lavagens (Hatch/Sedan, SUV, Camionete), polimento e alimentação (itens cadastrados)
- **Saídas** — cozinha, funcionário e lava-jato
- **Dashboard** — métricas em tempo real, gráficos e movimentações recentes
- **Mobile-first** — navegação inferior fixa, botões grandes e interface intuitiva

## Stack

- Next.js 15 + React + TypeScript
- TailwindCSS + Shadcn/UI
- Framer Motion
- Recharts
- Supabase (PostgreSQL)

## Configuração

### 1. Instalar dependências

```bash
npm install
```

### 2. Configurar Supabase

1. Crie um projeto em [supabase.com](https://supabase.com)
2. No SQL Editor, execute o conteúdo de `supabase/migrations/001_initial_schema.sql`
3. Copie as credenciais do projeto

### 3. Variáveis de ambiente

```bash
cp .env.example .env.local
```

Preencha no `.env.local`:

```
NEXT_PUBLIC_SUPABASE_URL=https://seu-projeto.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=sua-chave-anon
```

#### Cofre e fila pública

O cofre fica desativado por padrão. Antes de publicar o frontend desta versão,
aplique e verifique as migrations de cofre e `20261205212841_garantir_dia_fila.sql`;
o marcador de ativação é obrigatório mesmo com o cofre desativado. Confira também
as migrations anteriores da fila e de clientes. Sem o marcador, os cálculos de caixa
ficam indisponíveis para evitar um saldo incorreto.

Para usar o cofre sem login administrativo, aplique também a migration
`20261205214545_cofre_operacional_publico.sql`, habilite Anonymous Sign-Ins no
projeto Supabase e configure `NEXT_PUBLIC_COFRE_ENABLED=true` e
`NEXT_PUBLIC_FILA_ANON_AUTH_ENABLED=true` no build. A sessão anônima usa
armazenamento separado e não substitui uma sessão financeira existente. Qualquer
pessoa com acesso ao aplicativo poderá consultar o saldo e registrar transferências
para o cofre; limites e CAPTCHA não substituem autenticação de pessoal autorizado.
A criação de usuários anônimos exige atenção a limites, CAPTCHA e políticas RLS.

Depois do primeiro depósito, não desative a flag nem volte para uma versão antiga:
versões anteriores não consultam o marcador e podem mostrar ou gravar caixa errado.
Interrompa operações durante o rollout e valide migrations, contas, virada de dia e
relatórios antes de liberar depósitos. Escritas retroativas e clientes antigos ainda
exigem reconciliação e controle operacional; o marcador não os corrige.

### 4. Executar

```bash
npm run dev
```

Acesse [http://localhost:3000](http://localhost:3000)

## Deploy no Render (Static Site)

O projeto está configurado para export estático (`output: "export"`). A pasta gerada é `out/`.

### Opção 1 — Blueprint (`render.yaml`)

1. Faça push do repositório no GitHub
2. No [Render](https://render.com), crie um **Static Site** conectado ao repo
3. O `render.yaml` já define build e publish path

### Opção 2 — Configuração manual

| Campo | Valor |
|-------|-------|
| **Build Command** | `npm ci && npm run build` |
| **Publish Directory** | `out` |
| **Node Version** | `20` |

### Variáveis de ambiente no Render

Configure **antes do build** (são embutidas no bundle):

```
NEXT_PUBLIC_SUPABASE_URL=https://seu-projeto.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=sua-chave-anon
```

> Use a chave **anon** ou **publishable** do Supabase. Não exponha a `service_role` nem a senha do banco.

### Testar build local

```bash
npm run build
# arquivos estáticos em ./out
```

## Estrutura

```
src/
├── app/                  # Páginas (dashboard, entrada, saída)
├── components/           # UI components
│   ├── dashboard/        # Cards, gráficos, movimentações
│   ├── entrada/          # Formulário de entradas
│   ├── saida/            # Formulário de saídas
│   ├── modals/           # Iniciar/Finalizar dia
│   └── layout/           # Header, navegação inferior
├── services/             # Camada de dados Supabase
│   ├── dias.service.ts
│   ├── entradas.service.ts
│   └── saidas.service.ts
├── lib/                  # Supabase client, formatação
└── types/                # Tipos TypeScript
```

## Preços configurados

| Serviço        | Valor  |
|----------------|--------|
| Hatch/Sedan    | R$ 55 (editável) |
| SUV            | R$ 70 (editável) |
| Camionete      | R$ 80 (editável) |
| Polimento      | +R$ 10 (editável)|
| Alimentação    | Itens cadastrados |

## Fluxo de uso

1. Abrir o app pela manhã
2. Clicar em **INICIAR DIA** e informar o caixa inicial
3. Registrar entradas (lavagens, PF) e saídas (gastos) ao longo do dia
4. Ao final, clicar em **FINALIZAR DIA** para ver o relatório completo
