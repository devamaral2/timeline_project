-- A transcrição de um vídeo do YouTube é um artefato do tipo `youtube_transcript`, e não uma nota. O documento do
-- pedido de transcrição nascia como `text`: o que um pedido já feito guarda muda de tipo. Quem decide é o pedido
-- (`data.artifactId`), e não o texto: a página comum guardada na Leitura diária continua nota. O dado é o mesmo
-- (`{ body }`) e a data de alteração fica, para a lista não mudar de ordem.
UPDATE artifacts
SET type = 'youtube_transcript'
WHERE type = 'text'
  AND EXISTS (
    SELECT 1 FROM tasks
    WHERE tasks.kind = 'save_content_with_transcription'
      AND tasks.user_id = artifacts.user_id
      AND tasks.data ->> 'artifactId' = artifacts.id
  );
