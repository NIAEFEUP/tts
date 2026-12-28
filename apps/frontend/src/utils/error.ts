export const exchangeErrorToText: Record<string, string> = {
  'classes-overlap': 'Ao realizar esta troca, haveriam conflitos para alguma pessoa envolvida na troca.',
  'exchange-enrollment-stale':
    'O horário de uma das pessoas envolvidas mudou no Sigarra. Atualiza o horário e tenta novamente.',
  'schedule-classes-not-found':
    'As turmas do teu horário no Sigarra ainda não estão disponíveis no TTS. Contacta o NIAEFEUP.',
  'sigarra-unavailable': 'Não foi possível confirmar o horário no Sigarra. Tenta novamente daqui a pouco.',
  'students-with-incorrect-classes': 'Alguma das pessoas envolvidas não está numa das turmas incluídas na troca.',
  'duplicate-request': 'Já existe um pedido de troca igual a este.',
  'duplicate-request-by-other-student':
    'O outro estudante já propôs esta troca. Podes aceitá-la na aba "Recebidos" da página de pedidos.',
  'offer-closed': 'Este pedido já foi cancelado ou expirou.',
  'cycle-accepted': 'A troca já foi aceite por todas as pessoas envolvidas e já não pode ser cancelada.',
  'no-pending-cycle': 'Este pedido não tem nenhuma troca pendente.',
  'claim-changed': 'A troca mudou. Atualiza a página e tenta novamente.',
  'already-claimed': 'Já existe uma troca proposta para este pedido.',
  'offer-not-open': 'Este pedido já não está aberto.',
  'not-urgent': 'Só os pedidos urgentes têm uma mensagem que possas editar.',
  'creator-not-enrolled': 'A pessoa que criou o pedido já não está na turma que oferece.',
  'own-offer': 'Não podes propor uma troca ao teu próprio pedido.',
  'not-enrolled': 'Não estás inscrito na turma que esta troca exige.',
  'exchange-period-closed': 'O período de trocas desta unidade curricular está encerrado.',
  forbidden: 'Não tens permissão para fazer isto neste pedido.',
  'not-found': 'Este pedido já não existe.',
  'invalid-permutation': 'Esta troca não é válida.',
  'invalid-class': 'A turma de origem e a turma de destino têm de pertencer à mesma unidade curricular.',
  'invalid-participants': 'Uma troca direta tem de ser realizada entre ti e exatamente outro estudante.',
  'participant-not-found': 'O estudante selecionado já não existe.',
  'occurrence-not-found': 'A unidade curricular selecionada já não está disponível.',
  'type-not-supported': 'Este tipo de troca não é suportado.',
  'validation-error': 'O pedido não é válido.',
  unauthorized: 'A tua sessão expirou. Inicia sessão novamente.',
}

export const enrollmentErrorToText: Record<string, string> = {
  'already-enrolled': 'Já tens inscrição numa das unidades curriculares selecionadas.',
  'duplicate-enrollment-option': 'Selecionaste a mesma unidade curricular mais do que uma vez.',
  'duplicate-enrollment-request': 'Já tens um pedido para uma das unidades curriculares selecionadas.',
  'exchange-period-closed': 'O período de trocas está encerrado para uma das unidades curriculares selecionadas.',
  'occurrence-not-found': 'Uma das unidades curriculares já não está disponível.',
  'validation-error': 'O pedido não é válido. Verifica as unidades curriculares selecionadas.',
}

export const scheduleRefreshErrorToText: Record<string, string> = {
  'internal-error': 'Ocorreu um erro ao atualizar o horário. Tenta novamente daqui a pouco.',
  'schedule-classes-not-found':
    'As turmas do teu horário no Sigarra ainda não estão disponíveis no TTS. Contacta o NIAEFEUP.',
  unauthorized: 'A tua sessão expirou. Inicia sessão novamente.',
}
