import { Router } from "express";
import { z } from "zod";
import {
  abrirSessao,
  registrarEntradaOperador,
  registrarSaidaOperador,
  registrarMovimentacao,
  calcularValorEsperado,
} from "../services/sessaoCaixaService";
import { RegraNegocioError } from "../utils/helpers";

export const sessaoRouter = Router();

// ---------------------------------------------------------------------
// POST /sessoes/abrir
// Abre uma nova sessao (posse) de caixa para um turno.
// ---------------------------------------------------------------------
const abrirSessaoSchema = z.object({
  turnoDefinicaoId: z.string().uuid(),
  data: z.coerce.date(),
  valorContadoAbertura: z.number().nonnegative(),
  liderAberturaId: z.string().uuid(),
  supervisorAberturaId: z.string().uuid(),
});

sessaoRouter.post("/sessoes/abrir", async (req, res, next) => {
  try {
    const body = abrirSessaoSchema.parse(req.body);
    const sessao = await abrirSessao(body);
    res.status(201).json(sessao);
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------
// POST /sessoes/:id/presenca/entrada
// POST /sessoes/:id/presenca/saida
// ---------------------------------------------------------------------
const presencaSchema = z.object({ operadorId: z.string().uuid() });

sessaoRouter.post("/sessoes/:id/presenca/entrada", async (req, res, next) => {
  try {
    const { operadorId } = presencaSchema.parse(req.body);
    const presenca = await registrarEntradaOperador(req.params.id, operadorId);
    res.status(201).json(presenca);
  } catch (err) {
    next(err);
  }
});

sessaoRouter.post("/sessoes/:id/presenca/saida", async (req, res, next) => {
  try {
    const { operadorId } = presencaSchema.parse(req.body);
    const presenca = await registrarSaidaOperador(req.params.id, operadorId);
    res.json(presenca);
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------
// POST /sessoes/:id/movimentacoes
// Registra sangria, reposicao, troco, ajuste ou venda. `valor` deve
// ser SIGNED (negativo para sangria, positivo para reposicao etc).
// ---------------------------------------------------------------------
const movimentacaoSchema = z.object({
  tipo: z.enum(["VENDA", "SANGRIA", "REPOSICAO", "TROCO", "AJUSTE"]),
  valor: z.number(),
  operadorId: z.string().uuid(),
  horarioEvento: z.coerce.date(),
  observacao: z.string().optional(),
});

sessaoRouter.post("/sessoes/:id/movimentacoes", async (req, res, next) => {
  try {
    const body = movimentacaoSchema.parse(req.body);
    const movimentacao = await registrarMovimentacao({
      sessaoCaixaId: req.params.id,
      ...body,
    });
    res.status(201).json(movimentacao);
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------
// GET /sessoes/:id/valor-esperado
// Util para o lider acompanhar o saldo esperado antes de encerrar.
// ---------------------------------------------------------------------
sessaoRouter.get("/sessoes/:id/valor-esperado", async (req, res, next) => {
  try {
    const valorEsperado = await calcularValorEsperado(req.params.id);
    res.json({ sessaoCaixaId: req.params.id, valorEsperado });
  } catch (err) {
    next(err);
  }
});

// Middleware de erro local para mensagens de regra de negocio amigaveis
sessaoRouter.use((err: any, _req: any, res: any, next: any) => {
  if (err instanceof RegraNegocioError) {
    return res.status(400).json({ erro: err.message });
  }
  next(err);
});
