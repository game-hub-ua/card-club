# Подключение игр к ядру Game Club

## Реестр и возможности

Добавьте постоянный ID игры в `game-registry.mjs` и её карточку в каталог `index.html`. Каталог получает статус готовности из реестра. Модуль доступен через `ClubCore.games`.

| Игра | Сетевые ставки | Награды за игру с ботами | Статистика матчей | Долговременное сохранение |
| --- | --- | --- | --- | --- |
| Дурак | Да | Да | `durakStats` | |
| Война | Да | Да | `warStats` | |
| Ведьма | Да | Да | `witchStats` | |
| Магнат | | | | `magnateSave` |

Возможности задаются флагами `onlineStakes`, `soloRewards`, `statistics`, `persistentSaves`. Долговременные награды «Магната» указаны через `completionRewards`. Для ставок и наград за матчи нужен ключ `statsKey`, поскольку финансовая статистика обновляется в той же транзакции. Долговременная игра указывает `saveKey` и использует собственную логику изменения сохранения через общую транзакцию профиля. Текущий пример — `C.saveMagnate()`.

## Обязательное использование ядра

- Для онлайн-игры используйте `C.stakes.context()`, `create()`, `join()`, `open()`, `bet()` и `drive()`. ID раунда создаётся до ставок в `open()` и используется до завершения расчётов.
- Передавайте финальное публичное состояние в `C.stakes.finalize()`. Реестр выбирает правило `distribute()`, которое рассчитывает доли по подтверждённым ставкам и результату. Оно получает `state`, `meta`, `uidAt`, `eligible`, `pot` и возвращает объект UID → сумма либо `null` для возврата. Функция должна быть детерминированной, без сетевых запросов, случайности и побочных эффектов. Ядро проверяет получателей и сохранение суммы банка.
- Для результата матча вызывайте `C.recordGame({uid, game, id, mode, result, base, bonus})`. ID создаётся при начале партии. Суммы случайных наград фиксируются до транзакции, серия побед рассчитывается внутри неё.
- Для прочих одноразовых изменений баланса используйте `C.applyGemOperation(id, delta)` с одним и тем же ID при повторе. Если операция также выдаёт контент или меняет сохранение, эти записи и баланс должны входить в одну транзакцию профиля. Переиспользуйте проверку суммы и остатка из ядра.
- В интерфейсе объявляйте результат после подтверждённой записи. При смене аккаунта отменяйте действия, привязанные к прежнему UID. Восстановление ставок и выплат уже запускается по финансовым записям профиля при входе.

Сохраняйте существующие пути базы, ID и отметки операций. Нельзя начислять повторно по старым неоднозначным флагам. Гостевой режим хранится локально. Транзакции клиента обеспечивают согласованность штатных действий, а разрешения и защита от изменённого клиента зависят от действующих правил Firebase.

## Проверки

Запустите `node --test tests/game-registry.test.mjs`. Проверьте новые доли банка, ничьи, неподдерживаемые возможности и совместимость существующих ключей. Финансовые интеграционные тесты выполняйте только на локальных эмуляторах проекта `demo-game-club`.

## WITCH-020A: первый этап локальной интеграции (не релиз)

Реестр сообщает `getStakeConfig(game, difficulty)`, `isValidStake(game, difficulty, amount)`,
`getQuickStakes(game, difficulty)`; те же функции доступны в ClubCore. Исторические
ID сложности Ведьмы: 1 — лёгкий (0–1000), 3 — средний (5–1000), 2 — сложный (10–1000).
Для Дурака и Войны диапазон по-прежнему 1–1000, без новых настроек быстрых ставок.
Магнат не поддерживает ставки. В `C.stakes.open()` для игры с явной конфигурацией
записывается её снимок в `stakeRound.stakeConfig` внутри транзакции комнаты.
Снимок не требуется старым раундам Дурака и Войны. Новые операции Ведьмы проверяются
по сохранённому снимку, в том числе при оплате, возврате и выплате.

Нулевая ставка — отдельный случай существующей квитанции ставки в `gemOperations`.
Она не меняет баланс. Обычная операция `C.applyGemOperation(id, 0)` запрещена.
Для нулевого участия используются те же переходы и идентификаторы, что для положительной ставки.
Победившие участники с подтверждённой нулевой ставкой сохраняют право на долю банка по правилам Ведьмы.
Финал нового раунда ожидает общий публичный формат `state.over`, `state.gid`, `state.result.witch`,
`state.fin` (порядок выхода); принимаются только допустимые размеры стола и полные результаты.
Если Ведьмой остался бот, правило реестра возвращает null, то есть индивидуальные возвраты.
Для остальных случаев веса 50/20/15/10/5 (2 участника: 100% победителю),
веса мест ботов исключаются, остатки раздаются детерминированно.

На этом этапе старый клиент комнат Ведьмы ещё работает через прежний путь `rooms/witch_{code}`.
Он не переводится на `C.stakes` до завершения адаптации и восстановления старых квитанций.
Стоимость auto/shuffle (по 1 алмазу) уже описана в реестре, но новый API оплаты пока не подключён.
Нельзя использовать этот этап для публикации. Проверки в Node.js не заменяют Firebase Emulator,
регрессию веб-интерфейсов, проверку конкурирующих клиентов и реальную доступность.

## WITCH-020A: второй этап — универсальная оплата действий (промежуточный пакет)

Новый модуль `core/paid-actions.mjs` подключён через `ClubCore.paidActions`, но старый
клиент Ведьмы пока НЕ вызывает его. Цена `C.getPaidActionCost('witch', 'auto' | 'shuffle')`
равна одному алмазу. Для других игр (включая Магната) возможность не активирована.

### Общий контракт

Одна команда содержит `{ uid, id, game, round, action, mode, room, cost }`.
`mode` — online или solo, `room` — шестизначный код только для online.
Присваивайте уникальный ID **один раз**, храните его до окончательного исхода,
указывайте UID текущего аккаунта и цену из реестра. Повтор с тем же ID возвращает
ранее подтверждённое состояние. Другие параметры или цена под тем же ID — конфликт.
Изменение цены не меняет уже созданную квитанцию.

Финансовые записи хранятся в прежнем `users/<uid>/gemOperations/op_paid-<id>`.
Обычные числовые записи и квитанции ставок не конвертируются. Идентификатор
привязан к пользователю, функции, игре, раунду, режиму, комнате и цене.
Общая транзакция профиля `gemProfileTransaction` и расчёт `nextGemBalance`
переиспользуются обычной оплатой, ставками и платными действиями.
Состояния квитанции: reserved, executing, confirmed, refunded, cancelled, insufficient.
Последние четыре — конечные. cancelled до дебета — запись без изменения баланса.

API владельца квитанции:
- `reserve(command)`: подготовить привязку и зарезервировать цену; вернуть состояние.
- `begin(command)`: для online, передать оплаченную команду в очередь комнаты.
- `confirm(command)`: сверить сохранённый исход; подтверждение очереди не означает успех.
- `refund(command)`: отменить ещё не исполненную операцию; если выполнена, подтвердить оплату.
- `recover(command)`, `recoverAll(uid)`: сверить сохранённые данные и возобновить расчёт;
  неоднозначность не приводит к автоматическому повторному действию, списанию или возврату.
- `pending(gemOperations, uid)`: найти только новые незавершённые квитанции данного аккаунта.

Вызывать действия владельца можно только при совпадении текущего UID и наличии
подключения. Любое исключение транспорта означает неизвестный результат:
проверить квитанцию с тем же ID, а не создавать новую оплату.

### Онлайн

1. В транзакции существующей комнаты `rooms/<game>/<code>` записывается
   `paidActionDecisions/<uid>/<id>` со статусом prepared и неизменной привязкой.
2. После подтверждения prepared транзакция профиля резервирует средства.
3. `begin` меняет квитанцию на executing, затем переводит prepared → queued.
4. Хост вызывает `executeOnline(command, {uid, clientId, connection}, expectedRevision, change)`.
   Проверяются действующий круг, участник, хост, подключение хоста и версия состояния.
   Чистая функция `change({state,hands,voicePrivate})` возвращает допустимое изменение
   `{state, hands?, voicePrivate?}`; `state.gid` совпадает с раундом, `state.ver`
   должен вырасти. Нельзя менять квитанции, ставки или произвольные поля комнаты.
   Реализация использует ту же транзакцию комнаты для эффекта и отметки executed.
   `undefined` — временная невозможность, `null` — окончательный отказ хоста (cancelled).
   Повторный вызов после executed/cancelled не выполняет функцию изменения.
5. Владелец квитанции сверяет подтверждённый executed/cancelled и закрывает её.
   При конфликте возврата и выполнения только один исход может попасть в комнату.
   Возврат не делает новую кредитную запись без прежнего дебета.
6. Оставшийся prepared/queued можно отменить, когда тот же игровой процесс
   закончился/отменён или заменился новым. Если запись/комната исчезла, исход
   неизвестен: не начислять средства автоматически и не восстанавливать комнату.
   Автоматические слушатели сверяют pending-квитанции при входе, подключении,
   изменении отметки, изменении раунда и возврате к вкладке.

Важное условие подключения: новая Ведьма должна публиковать ВСЕ соответствующие
игровые переходы с проверкой версии, без перезаписи более новой версии локальным
checkpoint или поздним сетевым пакетом. Хост должен восстанавливать свою игровую
копию из подтверждённого результата транзакции. Случайные перестановки и планы
действия фиксируются до повторяемого callback; никакого DOM, звука, генерации
нового случайного числа или сторонних эффектов внутри callback.

Отметки исполнения нельзя удалять при завершении/повторе/отмене комнаты, пока
существует риск незавершённой квитанции. Ядро сохраняет их при finalize, open и
выходе из лобби с доказательствами. Компактизация старых отметок — отдельная
задача после сверки конечных квитанций; пока автоматической очистки нет.

### Одиночный режим

В прежней Ведьме состояние одиночной партии сохранялось локально, а оплата
и применение эффекта шли отдельно. Такой порядок не может достоверно доказать
результат на другом устройстве. Поэтому выбран новый необязательный механизм
игрового checkpoint (НЕ финансовое хранилище) в
`users/<uid>/paidActionCheckpoints/<game>` — одна последняя версия на игру/аккаунт.

- `saveSoloCheckpoint({uid, game, round, expectedRevision, revision, state})`:
  сохраняет JSON состояния с проверкой предыдущей версии (CAS).
  `expectedRevision: null` только при создании первого checkpoint.
  Для новой партии требуется известная версия предыдущей. Ревизии уникальны.
  JSON хранится строкой, чтобы RTDB не удаляла null/пустые поля.
  Предварительный предел: 64 KiB на состояние; он требует проверки реальной игры.
- `reserve` для solo требует подтверждённого checkpoint нужной партии.
- `executeSolo(command, expectedRevision, revision, change)`:
  сохраняет новую игровую версию и confirmed-квитанцию в одной транзакции профиля.
  `change` получает копию игрового состояния; возвращает изменённое состояние,
  undefined для временной невозможности, null для окончательного отказа
  (атомарный возврат). Устаревшая ревизия не исполняется.
- `refund` и `executeSolo` конкурируют в одной транзакции профиля.
  Конечная квитанция не меняется. При замене/отсутствии checkpoint восстановление
  возвращает незакрытый резерв: исполнение могло подтвердиться только вместе
  с квитанцией в этой же транзакции. Пока текущий checkpoint соответствует раунду,
  резерв остаётся доступным для продолжения или явной отмены.

Перед подключением кнопок необходимо перевести все релевантные переходы solo
на этот контроль версии и восстановление состояния. Не применять платный
эффект локально прежде подтверждённой транзакции и не смешивать старые и новые
квитанции одной операции. На этом этапе UI, старые Witch-операции и реальные
профили не переключены на новый механизм.

### Ограничения

Модельные тесты подтверждают штатные последовательности и точки обрыва в
транзакционном протоколе, но не подтверждают правила доступа RTDB, работу
на нескольких реальных устройствах, фактические Firebase повторы или защиту
от изменённого клиента. Нужны Firebase Emulator и ревью всех путей записи
игрового состояния перед публикацией. При отсутствии активных клиентов
восстановление ждёт подключения; при утрате доказательства в online состояние
остаётся pending. Никаких изменений рабочей базы/правил и публикации на этапе 2.

## WITCH-020A, этап 3A — адаптер общих онлайн-комнат (не активирован в HTML)

Новые комнаты имеют путь `rooms/witch/<code>` и протокол `club-stakes-v1`.
Исторические комнаты `rooms/witch_<code>` не читаются и не изменяются новым
адаптером. Нельзя автоматически переключать финансовую обработку на старую
схему при ошибке новой. Сохранённое членство должно включать UID, код,
протокол и clientId; хост в фазе play дополнительно проверяет актуальный
полный игровой checkpoint.

Для игр с явно заданной конфигурацией ставок:
- `C.stakes.draftBet(context, amount)` — выбор хоста в lobby, без списания;
  `open` переносит подтверждённый выбор в новый финансовый раунд.
- `fillOne(context, botName)`, `fill`, `join` — используют реальные места
  комнаты; заполнение ботами доступно только хосту.
- `cancelRound(context, id)` — отмена betting участником, paying хостом,
  play только действующим хостом. Расчёт и возврат выполняет общее ядро.
- `resetLobby(context, id)` — только после закрытия всех подтверждённых
  ставок; предыдущие решения платных функций сохраняются.
- `publish(context, id, expectedRevision, {state,hands,voicePrivate}, action?)`
  — публикация общей игровой ревизии. Проверяет текущий round, hostSession,
  локальный hostConnection и epoch. Первая ревизия 1 при expectedRevision
  null, далее +1. Последний ход и распределение банка записываются вместе.
  Прежний finish для игр с конфигурацией ставок отклоняется: в новом
  клиенте используется publish, а у уже действующих игр — прежний finish.
- `queueAction(context, id, revision, actionId, {a,i,j?})` — только бесплатные
  draw/pair; повтор того же ID и содержимого не создаёт второй ход.
  Платные инструменты используют C.paidActions. При применении обычного
  хода publish удаляет очередь и сохраняет actionAcks в той же транзакции.
  Устаревшую/недопустимую команду хост отклоняет через discardAction с
  проверкой актуальной ревизии. Игровой движок обязан проверять правила хода.
- `drive` не восстанавливает истёкшую сессию хоста раньше отмены по
  пяти минутам подтверждённого отсутствия.

Модуль `witch-spark/club-room.mjs` преобразует снимок общей комнаты в
представление для интерфейса Ведьмы и вызывает только перечисленные общие
операции. При отказе или потере ответа, прежде чем повторять действие, нужно
получить актуальную ревизию/подтверждение; не повторять изменение локальной
руки и не генерировать произвольный новый идентификатор.
Возврат гостя из активной партии в меню сохраняет членство; при отмене или
завершении сохраняется возможность восстановления до расчёта ставки.
Присутствие, каталог комнат, обработчики HTML, сериализация игрового движка
и платные инструменты ещё не переключены. Не включать новый протокол до
завершения этих работ и проверки эмулятора. Фильтрация рук в представлении
не ограничивает прямое чтение базы модифицированным клиентом.

## WITCH-020A, этап 3B — локальный интерфейс общих комнат

Промежуточная реализация включается только локально, если действующая
конфигурация WITCH_SPARK_SOLO разрешает локальные испытания, по адресу
`http://127.0.0.1:8080/games/witch.html?club020a=1`. Без параметра
выбирается прежний путь. Публиковать этот пакет нельзя.

- Новый HTML-адаптер подключает каталог, вход, создание, ставки,
  присутствие, заполнение ботами, подготовку, возврат в партию и rematch.
- `club-host.mjs` формирует сохраняемый неизменяемый план хода с
  идентификатором writeId и ожидаемой ревизией. После потери ответа
  используется тот же план; полный checkpoint сохраняется до проведения
  транзакции. Повторный план не применяется к руке второй раз.
- Общие платные auto/shuffle и смена игровой ревизии записываются вместе
  с решением о выполнении. Последний платный ход и распределение банка
  также атомарны внутри корня комнаты. Никакой дополнительной записи
  баланса из адаптера.
- Хост без соответствующего checkpoint не вправе продлевать игровую
  сессию; его собственная текущая сессия отмечается отключённой через
  существующий механизм ядра, при этом финансовое восстановление
  участника сохраняется. Возобновление возможно до истечения тайм-аута,
  только с соответствующим сохранением. Через пять минут подтверждённого
  отсутствия применяется общий механизм отмены; требуется активный
  клиент. Нельзя считать потерю локальной копии доказательством, что
  другой клиент хоста отключён.
- Обычная игра против ботов, её награды и локальная оплата пока остаются
  на прежнем пути. Их перевод и проверка старых квитанций — отдельный
  следующий этап. Прежние комнаты и финансы не удаляются.
- Unit/model-тесты не заменяют Firebase Emulator, браузерные испытания,
  проверку читателей экрана, проверку доступных правил и независимое ревью.

## WITCH-020A, этап 4A — общие результаты и награды одиночной игры

Прежний `C.recordGame({uid,game,id,mode,result,base,bonus})` сохраняет
поведение Дурака и Пьяницы. Для игры с зарегистрированной `soloPolicy`
(сейчас только witch) при mode=bots передаётся необязательное для других
игр поле `details`:

```js
await C.recordGame({
  uid, game: 'witch', id: matchId, mode: 'bots',
  result: place < k ? 'win' : 'lose',
  details: {matchId, lv, k, deck, place}
});
```

Необходимость details: прежний интерфейс получает уже рассчитанные
суммы, но для Ведьмы нужно привязать место, колоду и сложность к тому же
финансовому ID, исключить изменение результата при повторе и проверить
старую квитанцию. Суммы для зарегистрированной политики определяются
внутри общей операции. Кредитование и запись статистики по-прежнему
выполняются одним существующим profile transaction / applyGameOutcome.
Отдельной финансовой подсистемы нет. Политика хранит только специфические
правила и совместимость форматов. Шансы, коэффициенты, порядок выбора
наибольшей успешной награды и уровни сохранены из WITCH-019J, включая
предварительную таблицу среднего уровня. Бонус за серию теперь
применяется при каждом пятом общем выигрыше клуба; серия конкретной
игры остаётся отдельным показателем в witchStats.

Повторная отправка результата возвращает уже зафиксированное решение,
даже если выпадут другие случайные числа. При идентичном историческом
witchRewardReceipts создаётся только историческая ссылка в gameResults,
без повторного увеличения баланса, статистики или общей серии. Наличие
противоречащей квитанции или common-маркера без общего результата
останавливает транзакцию. Для обратной совместимости новый результат
в той же транзакции создаёт зеркальную квитанцию старого формата
с protocol=club-v1: старый клиент увидит подтверждение и не начислит
повторно. Это защитный маркер, а не самостоятельная выплата. Лимит
старых квитанций 5000 сохранён; отдельное решение о хранении и очистке
требует согласования.

В новом локальном HTML-пути сохранены очередь незавершённых результатов,
повтор после потери ответа и после входа, а также доступное отображение
общей серии. На публичном сайте флаг preview отключён, старый вызов
сохранён. До появления сохранённого результата Firebase потеря локальной
очереди может привести к потере ещё не начисленной награды. Оплата auto
и shuffle в одиночной игре и серверно-хранимая игровая ревизия будут
переведены отдельно: их нельзя включать без единого CAS-сохранения
обычных ходов и платного действия. Восстановление старых wallet-операций
остается прежним. Не публиковать промежуточный пакет.

## WITCH-020A, этап 4B — сохранённая одиночная игра и общие платные действия

В локальном режиме `?club020a=1` новая авторизованная партия Witch
сохраняет все обычные ходы и платные действия в общей записи
`users/<uid>/paidActionCheckpoints/witch`. Формат состояния содержит
protocol=witch-solo-v1, game, notes, isStart. Переход формируется на
копии игрового состояния: видимая рука не меняется до подтверждения.
Используется CAS по точной предыдущей ревизии и новый уникальный ID.
Два устройства не могут успешно записать разные переходы одной ревизии.

Существующий API C.paidActions.saveSoloCheckpoint / executeSolo
используется без изменения финансовых правил. Добавлен общий
`inspectSolo({uid,game})` для получения подтверждённого checkpoint и
незавершённых solo-квитанций одного аккаунта. Это необходимый метод
чтения общего состояния (не отдельная операция с балансом).

Адаптер `witch-spark/club-solo.mjs` сохраняет идентификатор платного
намерения до резервирования. Шафл и автосброс стоят по 1 алмазу.
Эффект подтверждается атомарно с квитанцией через executeSolo.
При конфликте ревизии резерв возвращается. При потере ответа на
повторном входе не гадаем, был ли применён эффект: запрашиваем
подтверждённое состояние и отменяем незавершённые резервы прежним ID.
Уже подтверждённая оплата не возвращается и не выполняется снова.
Если локальная запись потеряна, используем сохранённые общие квитанции.
Такой выбор восстановления может отменить незавершённый запрос другого
устройства; он не отменяет выполненное действие или завершённую оплату.

Завершённый checkpoint не заменяется новым в штатном интерфейсе
до подтверждения результата через общий recordGame. Фоновое восстановление
может прочитать завершённую партию из профиля без локальной копии.
До завершения сохранения интерфейс не принимает следующий игровой ход.
При неизвестном результате останавливаем ботов и повторно проверяем
состояние. Старая локальная партия остаётся доступной, но платные
действия старой одиночной схемы в preview отключены; новая партия
использует только общий API. Гостевая игра и публичный режим не
переключаются. Исторические финансовые квитанции не удаляются.

Данные полного состояния и профильный CAS увеличивают трафик: необходим
замер Firebase Spark на реальном эмуляторе. Это клиентское согласование,
а не доверенный сервер. Проверка браузерного интерфейса, потери сети,
правил RTDB, TalkBack/NVDA и миграции старых операций остаётся обязательной.

### WITCH-020A Stage 5 — historical receipt recovery (local preview only)

New rooms and paid operations use the common API. Historical room paths
`rooms/witch_<code>` remain separate from `rooms/witch/<code>`.
In the local preview, historical rooms can be inspected, left, cancelled
where permitted, and settled, but cannot create another historical round
or purchase another historical tool. An already-started historical payment
round may still finish via its original protocol. Existing receipts are not
deleted or rewritten to a new ID.

`legacy-recovery.mjs` checks old receipt bindings and processes at most 12
pending records per pass, rotating through the list. Recovery uses the
authenticated profile and exact historical identifiers; it never starts a
new debit for an absent stake receipt. Old payouts are recomputed from the
historical finish order before crediting. An unconsumed v9 purchase can be
refunded in the same profile transaction that serializes use/refund.
Older receipt formats, conflicting bindings, and unknown results are held.

For old online tools, a persisted accepted marker means consumed for
historical accounting (not proof that the host executed the action). If the
same live round and member still exist but no acceptance exists, recovery
writes a rejection marker in the room transaction before refunding; the
historical action handler honors that marker, including after a lost reply.
A missing room, changed round, or inconsistent markers never justify a
refund. This is compatibility code only; new tools do not use it.
Do not activate with a mix of older clients that do not honor the rejection
marker. No server-side execution guarantee is implied. Retention and
resolution of ambiguous historical records remain review decisions.

### WITCH-020A Stage 6 — integration and accessibility acceptance

The six-client Node test uses six independent ClubCore/auth contexts and one
in-memory database. It exercises the room adapter, actual core stake
transactions, two missing acknowledgements, a rematch, two humans + four
bots, and the simulated 299999 / 300000 ms host-timeout boundary. It is not
a Firebase Emulator test. Durak and War remain unchanged, and the regression
tests exercise their original engines (Durak: 36 full deterministic games;
War: 240 deterministic games).

The Witch dialog restores focus to a visible trigger (or the table button)
and the lobby moves otherwise-lost focus to its readiness status after
disabling/hiding a control. Seat list elements persist across refreshes.
Keyboard/view behavior must still be checked using an actual browser.

On a **full** copy of the approved source with the cumulative patch applied,
run the following only against the existing isolated demo-game-club emulator.
No production credentials, rules, data import or deployment:
- `node --test tests/*.test.mjs`
- `node tests/browser/witch-a11y-smoke.mjs` (Playwright installed, Chromium
  executable available; override CHROMIUM_PATH and PLAYWRIGHT_MODULE if needed).
  Uses a local fake ClubCore/transport, never the production DB.
- `WITCH_EMULATOR_TEST=1 node tests/browser/witch-emulator-smoke.mjs`
  (site at 127.0.0.1:8080, Auth at 9099, RTDB at 9000). Real emulator only;
  disposable test identities and rooms are left in that local database.
  Browser blocks remote network except the Firebase SDK CDN; RTDB WebSockets
  limited to 127.0.0.1:9000. Enable `WITCH_EMULATOR_HOST_TIMEOUT=1` for the
  additional genuine five-minute disconnect scenario. Review the script before
  use; it is a prepared acceptance test, not yet validated against an emulator.

Manual accessibility checklist, for both TalkBack Android and NVDA Windows:
1. Open Witch, read table dialog heading, close and reopen from the table button.
2. Switch game/online tabs, create 6-player room, inspect settings labels and
   announced totals, or join by code; switch each of four languages.
3. Select quick bet and check spoken selection; custom bet via input and +/−;
   verify minimum and insufficient-balance disabled controls.
4. Confirm bet; focus should remain usable when the button is disabled;
   verify readiness status, add one bot, fill, and wait for all humans.
5. Play manually: select two matching cards, discard, navigate with keyboard
   and screen reader; check focus after re-render and after next move.
6. Return to lobby, quit/rejoin, close a modal and restore focus; verify that
   status updates do not reveal opponents' private cards.
7. Confirm purchase, disconnect/reconnect, and verify balance/statistics
   announcements without duplicate debit. Also test sound and collection UI.
Publish only after emulator, accessibility, independent review, and approval.

### Stage 6B / 7 acceptance checkpoint (not a release)

The real emulator smoke now requires an explicit Firebase config and a SHA-256
of the independently approved rules snapshot. Do not substitute permissive
rules or copy production data into the emulator. On an isolated local checkout:

```sh
WITCH_FIREBASE_CONFIG=/path/to/firebase.json node tests/browser/emulator-preflight.mjs
WITCH_FIREBASE_CONFIG=/path/to/firebase.json WITCH_APPROVED_RULES_SHA256=<approved-hash> WITCH_EMULATOR_TEST=1 node tests/browser/witch-emulator-smoke.mjs
python3 tests/browser/witch-static-a11y.py
node --test tests/*.test.mjs
```

Replace placeholders with actual values (do not type angle brackets).
Preflight validates the file and local port availability; it does not prove
the running emulator loaded that file. The operator must start the isolated
demo-game-club emulator with the reviewed configuration. The read-only
preflight in this workspace found no explicit config/rules or open local
ports. A historical rules file is not evidence of the deployed version.
No successful real Firebase or Playwright run is claimed here.

Stage 7 improves focus after card/target redraw, manual pair selection,
disabled payment controls, rematch, and the Witch shop/settings dialog.
Node tests exercise the real pair handlers with a small DOM model, roving
navigation, stale focus recovery, per-viewer narration privacy and four
language preference sets. Static markup checks supplement these tests.
Actual browser, TalkBack and NVDA acceptance (including audio and gameplay)
remains mandatory. No production, rules, or other game code changed in
this checkpoint.

### WITCH-020A final audit candidate — activation and rollback gate

The candidate is **not approved for deployment**. The reviewed configuration
now has an explicit `WITCH_CLUB_RELEASE = false`. Public `?club020a=1`
cannot change it. Localhost still requires the preview query and uses
demo-game-club only. Do not turn the release flag on just to test locally.
A future approved release must change the flag and refresh module version
tokens (including the config import) together, so a stale browser does not
load incompatible modules.

When integrated mode is enabled, the old Witch API rejects new room
creation/join/bet/start/tool/rematch, new paid-action debit/use, and
legacy bot rewards. Old `sync` requests are converted to recovery-only
`recoverRound` so a missing receipt cannot create a new debit.
Existing receipts, shop/catalog and old refund/recovery remain available.
This is a guard in the shipped client, **not** enforcement against old or
modified clients.

Before activation:
1. Compare approved active Firebase rules against the isolated emulator
   configuration; do not edit production rules as part of this patch.
2. Finish or cancel *all* old Witch rounds, reconcile existing receipts,
   and ask players to close stale clients. A legacy paying round cannot
   collect a new missing debit after the common flow is enabled.
3. Run real multi-client emulator tests and the full accessibility checklist
   (TalkBack/NVDA); review visual club consistency and measure Firebase
   traffic using representative six-player sessions. Model tests cannot
   certify real rules, traffic, WebSocket races or screen-reader behavior.
4. Obtain independent code review and explicit publication approval.
5. Retain the original source archive and compare its checksum. The review
   archive contains the cumulative patch and originals of changed existing
   files; newly added paths are listed separately. Use a separate checkout,
   not main. Apply just one appropriate patch.

Rollback BEFORE activation: apply the reverse cumulative patch to an exact
candidate checkout and verify the original file hashes. Rollback AFTER
activation is not a simple old-code redeployment: stop admission of new
Witch rounds and paid actions by an explicitly agreed maintenance procedure,
reconcile common receipts and active rounds, preserve their Firebase
records and recovery handlers, and review any mixed-version clients.
Do not delete receipts or switch back while new rounds are in progress.
No production migration or automatic rollback is executed by this package.


### PR #3 review follow-up — recovery (Draft)

- Shared paid-action recovery now scans authoritative profile receipts on each
  authenticated session, including the club home page. A pending solo
  reservation owned by a previous session can be refunded even when its
  checkpoint still exists. A current-session local purchase is not cancelled
  by its own profile notifications. Execution and refund are mutually exclusive
  in the same profile transaction. A second device signing in can cancel an
  earlier unexecuted reservation; the earlier device must observe the terminal
  result and cannot execute a refunded action. This is not a server lease.
- New paid-action reservations/execution still require a current registry entry.
  An existing bound receipt can be recovered even if its action is removed or
  its price changes. Recorded amount and evidence are authoritative for that
  receipt. Missing room/decision evidence remains pending, without a credit.
- Integrated legacy recovery performs bounded batches, reads the latest profile
  before each batch, and schedules the next batch while eligible work remains,
  even without new profile events. It pauses offline and resumes on reconnect;
  sign-out invalidates the scheduler. Ambiguous legacy records are preserved.
- **Owner decision, 30 December 2026:** a confirmed real participant with a
  zero stake is eligible for a positive bank share according to finish position,
  as in the existing model. A zero bank pays zero; if a bot is the Witch, refund
  individual stakes as before. No payout formula has changed. Submit this
  clarification for reviewer acknowledgment.
- The emulator acceptance script additionally verifies a solo reserve, explicit
  sign-out, sign-in on the club index, refund and a repeated recovery with no
  duplicate credit. A real run remains an acceptance gate.
- The release flag remains false. No production rules or data changes are
  permitted. Measure the extra startup profile transaction and bounded recovery
  reads under the approved local emulator before publication.
- A local Pages-build regression check uncovered that the existing public
  allowlist excludes `core/paid-actions.mjs`, despite its unconditional import
  by the club. The builder now permits precisely that public browser module;
  it does not expose other files in `core/`. The test uses a disposable local
  Git index and does not commit or publish anything.
