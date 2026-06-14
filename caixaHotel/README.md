# Sistema de Cadeia de Custodia do Caixa

Implementacao completa do fluxo de "posse do caixa" por turno, com
transferencia em 3 assinaturas, ocorrencias atribuidas ao turno
anterior e auditoria individual de quem registrou (ou nao registrou)
corretamente as movimentacoes.

## Stack

- Node.js + TypeScript
- Express (API REST)
- Prisma + PostgreSQL
- Zod (validacao de entrada)

## Como rodar

```bash
npm install

cp .env.example .env
# edite o .env com a sua connection string do Postgres

npx prisma migrate dev --name init
npm run prisma:seed   # cria os 3 turnos, usuarios de exemplo e a primeira sessao

npm run dev
```

> **Nota de ambiente**: `npx prisma generate` precisa baixar os
> binarios do engine em `binaries.prisma.sh`. Se voce estiver atras
> de um proxy/whitelist restrito, libere esse dominio (ou rode o
> projeto numa maquina com acesso normal a internet).

## Conceitos implementados

### 1. SessaoCaixa = "posse" do caixa

Cada turno, em cada dia, abre uma `SessaoCaixa`. Enquanto ela estiver
`ATIVA`, toda a responsabilidade financeira do caixa eh do turno
daquela sessao - independente de qual operador individual estiver na
maquina.

### 2. Movimentacoes com valor SIGNED

`MovimentacaoCaixa.valor` ja vem com o sinal correto:

- `SANGRIA` -> negativo (sai do caixa)
- `REPOSICAO` / `TROCO recebido` / `VENDA em dinheiro` -> positivo
- `AJUSTE` -> positivo ou negativo, conforme o caso

Isso permite calcular o **valor esperado** da sessao automaticamente:

```
valorEsperado = valorContadoAbertura + soma(valor das movimentacoes)
```

### 3. Cadeia de custodia em 3 assinaturas

```
POST /sessoes/:id/encerrar          -> assinatura do lider que ENTREGA
POST /transferencias/:id/conferir   -> assinatura do lider que RECEBE
POST /transferencias/:id/validar    -> assinatura do SUPERVISOR
```

So depois das 3 assinaturas a nova `SessaoCaixa` (posse do proximo
turno) eh criada e a anterior eh arquivada (`ENCERRADA`).

### 4. Regra de ouro: o turno seguinte nao herda divergencias

Na etapa de conferencia, `diferenca = valorContadoRecebimento - valorEsperado`.
Se `diferenca != 0`, o sistema **obriga** a criacao de uma `Ocorrencia`,
atribuida ao `turnoResponsavel` = sessao de ORIGEM (quem estava de
posse do caixa).

Na validacao, o supervisor decide:

- `NOVO_SALDO_BASE`: o proximo turno assume o valor efetivamente contado
  (o "buraco" fica registrado na ocorrencia, mas o caixa segue com o
  saldo real)
- `REPOSICAO_SUPERVISOR`: o supervisor repoe a diferenca em dinheiro, e
  o proximo turno abre exatamente no valor esperado original

### 5. Auditoria individual: quem nao registrou corretamente

Duas camadas, independentes da responsabilidade financeira do turno:

- **Registro atrasado**: se uma movimentacao for lancada mais de
  `TOLERANCIA_REGISTRO_MINUTOS` (15 min, configuravel em
  `src/utils/helpers.ts`) depois do horario do evento, o sistema cria
  um `ApontamentoIndividual` do tipo `REGISTRO_ATRASADO` para o
  operador que fez o lancamento.

- **Movimentacao nao registrada**: como `valorEsperado` ja contempla
  TODAS as movimentacoes lancadas, qualquer `diferenca` encontrada na
  conferencia eh, por definicao, algo que nao foi registrado (ou foi
  registrado com valor errado). O sistema entao cria um
  `ApontamentoIndividual` do tipo `MOVIMENTACAO_NAO_REGISTRADA`,
  marcado como `candidato`, para cada operador que registrou presenca
  (`PresencaOperador`) na sessao de origem. Isso estreita o universo
  de suspeitos sem afirmar culpa.

### 6. Score de qualidade de registro

`GET /auditoria/ranking` e `GET /auditoria/operadores/:id/score`
retornam um indicador de 0 a 100 por operador, baseado na proporcao de
registros feitos na hora vs. atrasados/nao registrados. Esse score eh
**independente** de quem paga a diferenca do caixa - serve para a
controladoria identificar padroes individuais ao longo do tempo.

## Endpoints

| Metodo | Rota | Descricao |
|---|---|---|
| POST | `/sessoes/abrir` | Abre a posse do caixa para um turno (lider + supervisor) |
| POST | `/sessoes/:id/presenca/entrada` | Marca operador como ativo no caixa |
| POST | `/sessoes/:id/presenca/saida` | Marca saida do operador |
| POST | `/sessoes/:id/movimentacoes` | Lanca sangria/reposicao/troco/ajuste/venda |
| GET  | `/sessoes/:id/valor-esperado` | Saldo esperado calculado em tempo real |
| POST | `/sessoes/:id/encerrar` | ETAPA 1: entrega do caixa (lider que sai) |
| POST | `/transferencias/:id/conferir` | ETAPA 2: conferencia (lider que entra) |
| POST | `/transferencias/:id/validar` | ETAPA 3: validacao (supervisor) |
| GET  | `/ocorrencias/:id` | Detalhe de uma ocorrencia/divergencia |
| GET  | `/dashboard/controladoria` | Visao geral: data, turnos, diferencas |
| GET  | `/auditoria/operadores/:id/score` | Score individual de registro |
| GET  | `/auditoria/ranking` | Ranking de todos os operadores |

## Exemplo de fluxo completo

```bash
# 1. Abrir sessao do Turno 1 (R$ 1.000,00)
POST /sessoes/abrir
{ "turnoDefinicaoId": "...", "data": "2026-06-14", "valorContadoAbertura": 1000,
  "liderAberturaId": "...", "supervisorAberturaId": "..." }

# 2. Operadores marcam presenca
POST /sessoes/:id/presenca/entrada  { "operadorId": "..." }

# 3. Durante o turno, lancamentos (sinais corretos!)
POST /sessoes/:id/movimentacoes
{ "tipo": "SANGRIA", "valor": -50, "operadorId": "...", "horarioEvento": "..." }

# valorEsperado agora = 1000 - 50 = 950

# 4. Lider do Turno 1 encerra e entrega (contou R$ 945)
POST /sessoes/:id/encerrar
{ "valorContadoEntrega": 945, "liderEntregaId": "..." }

# 5. Lider do Turno 2 confere (tambem contou R$ 945)
POST /transferencias/:id/conferir
{ "valorContadoRecebimento": 945, "liderRecebimentoId": "..." }
# diferenca = 945 - 950 = -5  -> Ocorrencia criada, responsavel = Turno 1
# Apontamentos MOVIMENTACAO_NAO_REGISTRADA criados para quem tinha presenca

# 6. Supervisor valida e decide
POST /transferencias/:id/validar
{ "supervisorId": "...", "proximoTurnoDefinicaoId": "...", "proximaData": "2026-06-14",
  "decisaoOcorrencia": "NOVO_SALDO_BASE", "justificativa": "..." }
# Nova SessaoCaixa do Turno 2 criada com valorContadoAbertura = 945
```

## Estrutura de pastas

```
prisma/
  schema.prisma   -> modelo de dados completo
  seed.ts         -> dados iniciais (3 turnos + usuarios de exemplo)
src/
  db.ts                       -> singleton do Prisma Client
  utils/helpers.ts            -> constantes e funcoes auxiliares
  services/
    sessaoCaixaService.ts      -> abertura, presenca, movimentacoes
    transferenciaService.ts    -> entrega / conferencia / validacao (3 assinaturas)
    auditoriaService.ts        -> apontamentos individuais, score e dashboard
  routes/
    sessaoRoutes.ts
    transferenciaRoutes.ts
    auditoriaRoutes.ts
  index.ts                    -> app Express
```
