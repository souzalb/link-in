This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

### Cache após mover ou copiar o projeto

O diretório `.next` contém arquivos gerados e cache com caminhos absolutos.
Não copie esse diretório entre máquinas ou pastas. Se aparecer um caminho antigo
no erro de compilação (por exemplo, `D:\projects\link-in`) ou `Next.js package not found`,
pare o servidor de desenvolvimento e execute, na pasta do projeto:

```bash
npm run dev:clean
```

Esse comando remove apenas `.next` e inicia o servidor novamente. Para limpar
os arquivos gerados sem iniciar o servidor, use `npm run clean`.
Se as dependências ainda não estiverem instaladas, execute `npm ci` primeiro.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Verificação do scanner

Execute `npm run test:scanner` para testar o código do scanner com câmera e
Supabase simulados. A suíte cobre 100 ciclos de leitura, callbacks duplicados,
parada durante a abertura da câmera, desmontagem, falhas de rede, timeout,
respostas atrasadas e concorrência na validação. O check-in só é confirmado
quando a atualização condicional de `issued` para `checked_in` retorna uma linha.

Antes de usar em um evento, valide também em um celular real, por HTTPS ou
localhost, com uma conta de scanner e ingressos de teste:

1. Leia ingressos diferentes repetidamente e repita um já utilizado.
2. Toque rapidamente em iniciar/parar e em escanear próximo.
3. Negue a câmera, autorize depois e tente novamente.
4. Alterne aplicativos, bloqueie a tela e volte à página; reinicie a câmera.
5. Desligue a rede durante uma validação e restaure a conexão. Uma resposta
   inconclusiva nunca autoriza entrada: releia o ingresso e confira o registro.
6. Leia o mesmo ingresso em dois aparelhos ao mesmo tempo; apenas um deve aprovar.

Os testes simulados não substituem essa verificação de câmera, navegador e
políticas do banco real. O timeout de validação não cancela uma gravação que já
chegou ao servidor, por isso não há repetição automática de check-in.

## Login e acesso dos alunos

- Novas contas recebem como senha inicial os seis dígitos do CPF informados pelo
  organizador. Zeros à esquerda são preservados.
- Recadastro e distribuição de convites mantêm a senha de contas existentes.
  A busca dessas contas percorre todas as páginas do diretório de autenticação.
- Para corrigir um acesso, abra **Eventos → Gerenciar evento → Acesso do aluno**,
  informe o e-mail cadastrado no evento, a nova senha e sua confirmação. A senha
  vale para todos os eventos da conta. Informe-a ao aluno por um canal privado;
  não há envio automático de senha.
- A redefinição exige perfil `admin` ou `super_admin`, vínculo do aluno com o evento
  e uma conta sem privilégios de organizador ou scanner. Uma falha na atualização
  é exibida ao administrador, sem mensagem de sucesso.
- O login normaliza o e-mail, preserva a senha digitada e diferencia credenciais
  inválidas, limite de tentativas e e-mail não confirmado.

Execute `npm run test:auth` para os testes de cadastro, autenticação, redefinição,
permissões, paginação e preservação de cookies. Os testes usam serviços simulados
e não alteram senhas reais.

Para auditar diferenças de maiúsculas/espaços nos vínculos antigos, execute
`node --env-file=.env.local scripts/normalize-student-emails.cjs`. O comando é
somente leitura por padrão e bloqueia correções quando existem vínculos duplicados
no mesmo evento, evitando mesclar cotas automaticamente.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

## Dashboard e gerenciamento de alunos

O dashboard usa eventos, cotas e ingressos do banco para apresentar atividade
por dia (horário de Brasília), situação dos ingressos e distribuição por evento.
A aba Alunos reúne busca, filtros, paginação, exportação CSV, cadastro, redefinição
de senha, ajuste de cota e exclusão global da conta.

### Implantação obrigatória

Antes de publicar esta versão, aplique no projeto Supabase a migração
`supabase/migrations/20261209000000_student_management.sql` pelo fluxo de
migrações ou pelo SQL Editor. Ela cria as funções transacionais e o campo
`allocations.archived_at`; os novos fluxos de emissão e gestão dependem dela.
A validação local não significa que a migração já foi aplicada no banco remoto.

A exclusão remove a conta de autenticação e os vínculos ativos de todos os
eventos, cancela ingressos ainda não utilizados e devolve a cota não consumida.
Check-ins permanecem no histórico e continuam consumindo capacidade. A operação
é atômica: se uma dependência impedir a remoção da conta, todas as alterações
são desfeitas. O histórico de exclusões fica em `student_deletions`, acessível
a administradores. A interface exige confirmação pelo e-mail do aluno.

Execute `npm run test:management` para testar a migração em PostgreSQL local
(PGlite), incluindo permissões, devolução, repetição da exclusão, rollback e
limites de cotas. Os testes usam dados fictícios; não excluem contas reais.
