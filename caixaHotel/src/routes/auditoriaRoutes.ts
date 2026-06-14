import { Router } from "express";
import {
  calcularScoreOperador,
  rankingScoreOperadores,
  detalheOcorrencia,
  dashboardControladoria,
} from "../services/auditoriaService";
import { RegraNegocioError } from "../utils/helpers";

export const auditoriaRouter = Router();

// GET /auditoria/operadores/:id/score
// Score individual de "qualidade de registro" - independente de quem
// paga a diferenca financeira do turno.
auditoriaRouter.get("/auditoria/operadores/:id/score", async (req, res, next) => {
  try {
    const score = await calcularScoreOperador(req.params.id);
    res.json(score);
  } catch (err) {
    next(err);
  }
});

// GET /auditoria/ranking
// Ranking de todos os operadores, do pior para o melhor score.
auditoriaRouter.get("/auditoria/ranking", async (_req, res, next) => {
  try {
    const ranking = await rankingScoreOperadores();
    res.json(ranking);
  } catch (err) {
    next(err);
  }
});

// GET /ocorrencias/:id
// Detalhe de uma ocorrencia (turno responsavel, assinaturas, candidatos)
auditoriaRouter.get("/ocorrencias/:id", async (req, res, next) => {
  try {
    const detalhe = await detalheOcorrencia(req.params.id);
    res.json(detalhe);
  } catch (err) {
    next(err);
  }
});

// GET /dashboard/controladoria
// Visao geral: data | turno entregou | turno recebeu | diferenca
auditoriaRouter.get("/dashboard/controladoria", async (_req, res, next) => {
  try {
    const dashboard = await dashboardControladoria();
    res.json(dashboard);
  } catch (err) {
    next(err);
  }
});

auditoriaRouter.use((err: any, _req: any, res: any, next: any) => {
  if (err instanceof RegraNegocioError) {
    return res.status(400).json({ erro: err.message });
  }
  next(err);
});
