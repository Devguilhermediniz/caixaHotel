import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  // -----------------------------------------------------------------
  // Definicao dos 3 turnos do hotel
  // -----------------------------------------------------------------
  const turno1 = await prisma.turnoDefinicao.upsert({
    where: { ordem: 1 },
    update: {},
    create: { nome: "Turno 1", horaInicio: "07:00", horaFim: "15:00", ordem: 1 },
  });
  const turno2 = await prisma.turnoDefinicao.upsert({
    where: { ordem: 2 },
    update: {},
    create: { nome: "Turno 2", horaInicio: "15:00", horaFim: "23:00", ordem: 2 },
  });
  const turno3 = await prisma.turnoDefinicao.upsert({
    where: { ordem: 3 },
    update: {},
    create: { nome: "Turno 3", horaInicio: "23:00", horaFim: "07:00", ordem: 3 },
  });

  // -----------------------------------------------------------------
  // Usuarios de exemplo
  // -----------------------------------------------------------------
  const maria = await prisma.usuario.upsert({
    where: { login: "maria" },
    update: {},
    create: { nome: "Maria", login: "maria", papel: "LIDER" },
  });
  const joao = await prisma.usuario.upsert({
    where: { login: "joao" },
    update: {},
    create: { nome: "Joao", login: "joao", papel: "LIDER" },
  });
  const carlos = await prisma.usuario.upsert({
    where: { login: "carlos" },
    update: {},
    create: { nome: "Carlos", login: "carlos", papel: "SUPERVISOR" },
  });
  const ana = await prisma.usuario.upsert({
    where: { login: "ana" },
    update: {},
    create: { nome: "Ana", login: "ana", papel: "OPERADOR" },
  });

  // -----------------------------------------------------------------
  // Abre a primeira sessao do dia (Turno 1), saldo inicial R$ 1.000,00
  // -----------------------------------------------------------------
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);

  const sessaoExistente = await prisma.sessaoCaixa.findFirst({
    where: { turnoDefinicaoId: turno1.id, data: hoje },
  });

  if (!sessaoExistente) {
    await prisma.sessaoCaixa.create({
      data: {
        turnoDefinicaoId: turno1.id,
        data: hoje,
        valorContadoAbertura: 1000.0,
        liderAberturaId: maria.id,
        supervisorAberturaId: carlos.id,
        status: "ATIVA",
      },
    });
  }

  console.log("Seed concluido:");
  console.log({ turno1, turno2, turno3, maria, joao, carlos, ana });
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
