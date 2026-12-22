/**
 * 大慈恩月光藏《入菩薩行論》（如石法師譯・五言修訂版）一～三品
 * 134 頌・2,690 字 ＋ 2026/12/23 ～ 2027/06/30 四階段複習排程
 */

window.ReciteDataRXL = (() => {
  const BOOK_ID = 'rxl';
  const BOOK_NAME = '入菩薩行論';
  const TARGET_DATE = '2027-06-30';

  const CHAPTER_NAMES = {
    1: '論緒＋第一品 菩提心利益',
    2: '第二品 懺悔罪業',
    3: '第三品 受持菩提心'
  };

  // 全部 134 頌原文（依品目分陣列，0-indexed 對應第 1 頌起）
  const STANZAS = {
  "1": [
    "遍禮佛佛子，及諸應敬者；依教今略說：佛子律儀行。",
    "昔無論未說，詩韻吾不善，豈敢言利他？撰此為修心。",
    "循此修善故，信亦暫增長；善緣等我者，見此容獲益。",
    "暇滿極難得，既得能成利，倘若利未辦，後世豈復得？",
    "猶於烏雲夜，剎那耀閃電；如是因佛力，世萌修福意。",
    "故善恆微弱，惡大極難堪，捨此菩提心，餘善豈能勝？",
    "多劫佛深思，見此最饒益。眾生依於此，順利獲勝樂。",
    "欲滅三有苦，及除眾不安，欲享福樂者，恆莫捨覺心。",
    "生死獄中囚，若生菩提心，即刻名佛子，人天應禮敬。",
    "如勝冶金料，得此垢身成無價佛陀身，故應持覺心。",
    "導師以慧觀，見彼極珍貴；欲出三界者，宜善持覺心。",
    "餘善如芭蕉，生果即枯槁；覺心樹生果，不枯反增茂。",
    "如人雖犯罪，依士得除畏；若有令脫者，畏者何不依？",
    "覺心如劫火，剎那毀諸罪。彌勒諭善財：覺心德無量。",
    "略攝菩提心，當知有二種：願求菩提心、趣行菩提心。",
    "如人盡了知，欲行正行別；如是智者知，二心次第別。",
    "願心於生死，雖生廣大果，猶不如行心，相續增福德。",
    "何時為度盡無邊眾有情，立志不退轉，受持此行心；",
    "即自彼時起，縱眠或放逸，福德相續生，量多等虛空。",
    "為信小乘者，妙臂問經中，如來自說故；其益極應理。",
    "若僅思療癒有情諸頭疾，具此饒益心，獲福無窮盡。",
    "況欲除有情無量不安樂，乃至欲成就有情無量德。",
    "是父抑或母，誰具此心耶？是仙或欲天，梵天有此耶？",
    "彼等為自利，尚且未夢及，況為他有情，生此饒益心？",
    "他人為自利，尚且未能發；生此珍貴心，稀有誠空前！",
    "珍貴菩提心，眾生安樂因，除苦妙甘霖，其福何能量？",
    "僅思利眾生，福勝供諸佛；何況勤精進利樂諸有情。",
    "眾生欲除苦，奈何苦更增；愚人雖求樂，毀樂如滅仇。",
    "於諸乏樂者多苦諸眾生，足以眾安樂，斷彼一切苦，",
    "更復盡其癡；寧有等此善？安得似此友？豈有如此福？",
    "若人酬恩施，尚且應稱讚；何況未受託，菩薩自樂為。",
    "偶備微劣食，嗟施少眾生，令得半日飽，人敬為善士。",
    "何況恆施與無邊有情眾，善逝無上樂，滿彼一切願。",
    "博施諸佛子，若人生惡心，佛言彼墮獄，久如心數劫。",
    "若人生淨信，得果較前增；佛子雖逢難，善增罪不生。",
    "何人生此心，我禮彼人身！誰令怨敵樂，歸敬彼樂源！"
  ],
  "2": [
    "為持珍寶心，我今供如來、無垢妙法寶、佛子功德海。",
    "鮮花與珍果、種種諸良藥、世間珍寶物、悅意澄淨水，",
    "巍巍珍寶山、靜謐宜人林、花嚴妙寶樹、珍果垂枝樹，",
    "世間妙芳香、如意妙寶樹、自生諸莊稼，及餘諸珍飾，",
    "蓮綴諸湖泊、悅吟美天鵝。浩瀚虛空界一切無主物，",
    "意緣敬奉獻牟尼諸佛子；祈請勝福田悲愍納吾供。",
    "福薄我貧窮，無餘堪供財；祈求慈怙主，利我受此供。",
    "願以吾身心，恆獻佛佛子；懇請哀納受，我願為尊僕！",
    "尊既慈攝護，利生無怯顧，遠罪淨身心，誓斷諸惡業！",
    "馥郁一淨室，晶地亮瑩瑩，寶柱生悅意，珠蓋頻閃爍；",
    "備諸珍寶瓶，盛滿妙香水，洋溢美歌樂；請佛佛子浴。",
    "香薰極潔淨浴巾拭其身，拭已復獻上香極妙色衣。",
    "亦以細柔服、最勝莊嚴物，莊嚴普賢尊、文殊觀自在。",
    "香遍三千界妙香塗敷彼猶如純鍊金，發光諸佛身。",
    "於諸勝供處，供以香蓮花、曼陀青蓮花，及諸妙花鬘。",
    "亦獻最勝香，香溢結香雲；復獻諸神饈，種種妙飲食。",
    "亦獻金蓮花，齊列珍寶燈，香敷地面上，散佈悅意花。",
    "廣廈揚讚歌，懸珠耀光澤，嚴空無量飾，亦獻大悲主。",
    "金柄撐寶傘，周邊綴美飾，形妙極莊嚴；常展供諸佛。",
    "別此亦獻供悅耳美歌樂，願息有情苦，樂雲常住留！",
    "惟願珍寶花如雨續降淋一切妙法寶、靈塔佛身前！",
    "猶如妙吉祥昔日供諸佛，吾亦如是供如來諸佛子。",
    "我以海潮音，讚佛功德海，願妙讚歌雲，飄臨彼等前。",
    "化身微塵數，匍伏我頂禮三世一切佛、正法最勝僧。",
    "禮敬佛靈塔菩提心根本，亦禮戒勝者、方丈阿闍黎。",
    "乃至菩提藏，歸依諸佛陀，亦依正法寶、菩薩諸聖眾。",
    "我於十方佛及具菩提心大悲諸聖眾，合掌如是白：",
    "無始輪迴起，此世或他生，無知犯諸罪或勸他作惡。",
    "或因癡所牽，隨喜彼作為，見此罪過已，佛前誠懺悔。",
    "惑催身語意，於親及三寶、師長或餘人，造作諸傷害。",
    "因昔犯眾過，今成有罪人；一切難恕罪，佛前悉懺悔。",
    "罪業未淨前，吾身或先亡；云何脫此罪？故祈速救護！",
    "死神不足信，不待罪淨否，無論病未病；壽暫不可恃。",
    "因吾不了知，死時捨一切，故為親與仇，造作諸罪業。",
    "仇敵化虛無，諸親亦煙滅，吾身必死亡，一切終歸無。",
    "人生如夢幻；無論何事物，受已成念境，往事不復見。",
    "復次於此生，親仇半已逝；造罪苦果報，點滴候在前。",
    "因吾不甚解命終如是驟，故起貪瞋癡，造作諸罪業。",
    "晝夜不暫留，此生續衰減，額外無復增，吾命豈不亡？",
    "臨終彌留際，眾親雖圍繞，命絕諸苦痛，唯吾一人受。",
    "魔使來執時，親朋有何益？唯福能救護，然我未曾修。",
    "放逸吾未知，死亡如是怖；故為無常身，親造諸多罪。",
    "若今赴刑場罪犯猶驚怖，口乾眼凸出，形貌異故昔；",
    "何況形恐怖魔使所執持，大怖憂苦纏，苦極不待言。",
    "誰能善護我離此大怖畏？睜大凸怖眼，四方尋救護。",
    "四方遍尋覓，無依心懊喪；彼處若無依，惶惶何所從？",
    "佛為眾怙主，慈悲勤護生，力能除眾懼，故我今歸依。",
    "如是亦歸依能除輪迴怖我佛所悟法，及諸菩薩眾。",
    "因怖驚顫慄，將身奉普賢；亦復以此身，敬獻文殊尊。",
    "哀號力呼求不昧大悲行慈尊觀世音：救贖罪人我！",
    "復於虛空藏，以及地藏王，一切大悲尊，由衷祈救護。",
    "歸依金剛持；懷瞋閻魔使，見彼心畏懼，四方速逃逸。",
    "昔違尊聖教，今生大憂懼；願以歸命尊，求速除怖畏！",
    "若懼尋常疾，尚須遵醫囑；何況貪等惑宿疾恆纏身。",
    "一瞋若能毀贍部一切人，療惑諸藥方，遍尋若不得；",
    "醫王一切智，拔苦諸聖教，知已若不行，癡極應訶責！",
    "若遇尋常險，猶須慎防護；況墮千由旬長劫險難處。",
    "或思今不死，安逸此非理；吾生終歸盡，死期必降臨。",
    "誰賜我無懼？云何定脫苦？倘若必死亡，為何今安逸？",
    "除憶昔經歷，今我復何餘？然因執著彼，屢違師教誡。",
    "此生若須捨，親友亦如是，獨行無定所，何苦結親仇？",
    "不善生諸苦，云何得脫除？故我當一心，日夜思除苦。",
    "吾因無明癡，犯諸自性罪，或佛所制戒，及餘眾過罪。",
    "合掌怙主前，以畏罪苦心，再三禮諸佛，懺除一切罪。",
    "諸佛祈寬恕往昔所造罪！此既非善行，爾後誓不為！"
  ],
  "3": [
    "欣樂而隨喜：一切眾有情，息苦諸善行、得樂諸福報。",
    "隨喜三學行─二乘菩提因；隨喜眾有情，實脫輪迴苦。",
    "隨喜佛菩提、佛子諸果地。亦復樂隨喜：能與有情樂發心福善海，及諸饒益行。",
    "我於十方佛，合掌誠祈請：為苦癡迷眾，燃亮正法燈！",
    "知佛欲涅槃，合掌速祈請：住世無量劫，莫遺世間迷！",
    "如是諸觀行，所積一切善，以彼願消除有情一切苦！",
    "乃至眾生疾尚未療癒前，願為醫與藥，並作看護士！",
    "盼天降食雨，解除飢渴難；於諸災荒劫，願成充飢食！",
    "為濟貧困者，願成無盡藏！願諸資生物悉現彼等前！",
    "為利有情故，不吝盡施捨身財諸受用、三世一切善。",
    "捨盡則脫苦，吾心成涅槃；與其死方捨，何若生盡施？",
    "吾既將此身，隨順施有情，一任彼歡喜，恆常打罵殺！",
    "縱人戲我身，侵侮並譏諷，吾身既已施，云何復珍惜？",
    "一切無害業，令身力行之。願彼見我者，悉獲眾利益！",
    "若人因見我，生起信憎心，願彼恆成為成辦眾利因！",
    "惟願毀我者，及餘害我者，乃至辱我者，皆長菩提緣！",
    "路人無怙依，願為彼引導，並作渡者舟、船筏與橋樑！",
    "求島即成島，欲燈化為燈，覓床變作床，需僕成彼僕！",
    "願成如意牛、妙瓶如意寶、明咒及靈藥、如意諸寶樹！",
    "如空及四大，願我恆成為，無量眾有情，資生大根本！",
    "迨至盡空際有情種種界殊途悉涅槃，願成資生因！",
    "如昔諸善逝，先發菩提心，復次循序住菩薩諸學處。",
    "如是為利生，我發菩提心；復於諸學處，次第勤修學。",
    "智者如是持清淨覺心已，復為增長故，如是讚發心：",
    "今生吾獲福，幸得此人身，復生佛家族，喜成如來子。",
    "爾後我當為宜乎佛族業，慎莫染污此無垢尊貴種！",
    "猶如目盲人，垃圾獲至寶；生此菩提心，如是我何幸！",
    "滅死勝甘露，即此菩提心；除貧無盡藏，是此菩提心；療疾最勝藥，亦此菩提心。",
    "彼為泊世途眾生休憩樹；復是出苦橋，迎眾離惡趣。",
    "彼是除惱熱清涼心明月；復是璀璨日，能驅無知霾。",
    "是拌正法乳所出妙醍醐。",
    "於諸漂泊客、欲享福樂者，此心能足彼，令住最勝樂。",
    "今於怙主前，筵眾為上賓，宴饗成佛樂，普願皆歡喜！"
  ]
};

  const BLOCKS = {
    A: { name: '區塊 A', title: '論緒＋第一品（1～36 頌）', chars: 720, ranges: [{ ch: 1, from: 1, to: 36 }] },
    B: { name: '區塊 B', title: '第二品前半（1～32 頌）', chars: 640, ranges: [{ ch: 2, from: 1, to: 32 }] },
    C: { name: '區塊 C', title: '第二品後半（33～65 頌）', chars: 660, ranges: [{ ch: 2, from: 33, to: 65 }] },
    D: { name: '區塊 D', title: '第三品全（1～33 頌）', chars: 670, ranges: [{ ch: 3, from: 1, to: 33 }] }
  };

  function getStanzaText(ch, num) {
    const arr = STANZAS[ch] || [];
    return arr[num - 1] || '';
  }

  function getStanzasByRanges(ranges) {
    const list = [];
    (ranges || []).forEach((r) => {
      if (Array.isArray(r.nums)) {
        r.nums.forEach((n) => {
          const text = getStanzaText(r.ch, n);
          if (text) list.push({ ch: r.ch, num: n, text });
        });
      } else {
        for (let n = r.from; n <= r.to; n++) {
          const text = getStanzaText(r.ch, n);
          if (text) list.push({ ch: r.ch, num: n, text });
        }
      }
    });
    return list;
  }

  function formatDateLabel(isoStr) {
    const d = new Date(isoStr + 'T00:00:00');
    const wk = ['日', '一', '二', '三', '四', '五', '六'];
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return mm + '/' + dd + '（' + wk[d.getDay()] + '）';
  }

  function addDays(isoStr, days) {
    const d = new Date(isoStr + 'T00:00:00');
    d.setDate(d.getDate() + days);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }

  function makeItem(obj) {
    return {
      bookId: BOOK_ID,
      book: BOOK_NAME,
      date_label: obj.date_label || formatDateLabel(obj.target_date),
      target_reps: obj.target_reps || 3,
      ...obj
    };
  }

  function buildSchedules() {
    const list = [];

    // ==================== 階段一：逐日喚醒與抓漏期（12/23 ～ 01/31） ====================
    const stage1 = [
      // 暖身週：區塊 A（論緒＋第一品）
      {
        id: 'RXL-001', section: '區塊 A', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2026-12-23', week_key: 'RXL-W01', type: '逐日細檢', char_count: 280, target_reps: 3,
        summary: '論緒＋第一品 1～14 頌｜論緒、暇滿難得、菩提心總體勝利',
        stanza_ranges: [{ ch: 1, from: 1, to: 14 }]
      },
      {
        id: 'RXL-002', section: '區塊 A', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2026-12-24', week_key: 'RXL-W01', type: '逐日細檢', char_count: 240, target_reps: 3,
        summary: '第一品 15～26 頌｜願行二心差別、行心恆增福德、發心稀有',
        stanza_ranges: [{ ch: 1, from: 15, to: 26 }]
      },
      {
        id: 'RXL-003', section: '區塊 A', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2026-12-25', week_key: 'RXL-W01', type: '逐日細檢', char_count: 200, target_reps: 3,
        summary: '第一品 27～36 頌｜利生勝福、對菩薩生惡心與淨信之果報',
        stanza_ranges: [{ ch: 1, from: 27, to: 36 }]
      },
      {
        id: 'RXL-W01', section: '區塊 A', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2026-12-26', end_date: '2026-12-27', date_label: '12/26～12/27', week_key: 'RXL-W01',
        type: '週末總檢', char_count: 720, target_reps: 2,
        milestone: '區塊 A 完成喚醒（第一品全 720 字）',
        summary: '週末總檢（區塊 A）｜連貫盲背第一品全（1～36 頌，720 字），標出卡頓頌',
        stanza_ranges: BLOCKS.A.ranges
      },

      // W1：區塊 B（第二品前半）
      {
        id: 'RXL-004', section: '區塊 B', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2026-12-28', week_key: 'RXL-W02', type: '逐日細檢', char_count: 140, target_reps: 3,
        summary: '第二品 1～7 頌｜世間一切無主物意緣供養',
        stanza_ranges: [{ ch: 2, from: 1, to: 7 }]
      },
      {
        id: 'RXL-005', section: '區塊 B', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2026-12-29', week_key: 'RXL-W02', type: '逐日細檢', char_count: 140, target_reps: 3,
        summary: '第二品 8～14 頌｜奉獻身心、淨室沐浴、獻衣塗香',
        stanza_ranges: [{ ch: 2, from: 8, to: 14 }]
      },
      {
        id: 'RXL-006', section: '區塊 B', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2026-12-30', week_key: 'RXL-W02', type: '逐日細檢', char_count: 140, target_reps: 3,
        summary: '第二品 15～21 頌｜花、香、飲食、燈、廣廈、傘蓋、歌樂供養',
        stanza_ranges: [{ ch: 2, from: 15, to: 21 }]
      },
      {
        id: 'RXL-007', section: '區塊 B', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2026-12-31', week_key: 'RXL-W02', type: '逐日細檢', char_count: 100, target_reps: 3,
        summary: '第二品 22～26 頌｜總供、讚歎、化身微塵頂禮、皈依三寶',
        stanza_ranges: [{ ch: 2, from: 22, to: 26 }]
      },
      {
        id: 'RXL-008', section: '區塊 B', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2027-01-01', week_key: 'RXL-W02', type: '逐日細檢', char_count: 120, target_reps: 3,
        summary: '第二品 27～32 頌｜合掌啟白、懺悔無始身語意三業罪過',
        stanza_ranges: [{ ch: 2, from: 27, to: 32 }]
      },
      {
        id: 'RXL-W02', section: '區塊 B', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2027-01-02', end_date: '2027-01-03', date_label: '01/02～01/03', week_key: 'RXL-W02',
        type: '週末總檢', char_count: 640, target_reps: 2,
        milestone: '區塊 B 完成喚醒（第二品前半 640 字）',
        summary: '週末總檢（區塊 B）｜連貫盲背第二品前半（1～32 頌，640 字），熟記供品次第',
        stanza_ranges: BLOCKS.B.ranges
      },

      // W2：區塊 C（第二品後半）
      {
        id: 'RXL-009', section: '區塊 C', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2027-01-04', week_key: 'RXL-W03', type: '逐日細檢', char_count: 140, target_reps: 3,
        summary: '第二品 33～39 頌｜思惟無常死決定、親仇虛幻、壽命衰減',
        stanza_ranges: [{ ch: 2, from: 33, to: 39 }]
      },
      {
        id: 'RXL-010', section: '區塊 C', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2027-01-05', week_key: 'RXL-W03', type: '逐日細檢', char_count: 140, target_reps: 3,
        summary: '第二品 40～46 頌｜臨終獨受苦痛、魔使來執、四方無依怖畏',
        stanza_ranges: [{ ch: 2, from: 40, to: 46 }]
      },
      {
        id: 'RXL-011', section: '區塊 C', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2027-01-06', week_key: 'RXL-W03', type: '逐日細檢', char_count: 140, target_reps: 3,
        summary: '第二品 47～53 頌｜怖畏歸依三寶與普賢、文殊、觀音等諸大菩薩',
        stanza_ranges: [{ ch: 2, from: 47, to: 53 }]
      },
      {
        id: 'RXL-012', section: '區塊 C', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2027-01-07', week_key: 'RXL-W03', type: '逐日細檢', char_count: 120, target_reps: 3,
        summary: '第二品 54～59 頌｜煩惱如宿疾須遵醫囑、墮險防護、死期必臨',
        stanza_ranges: [{ ch: 2, from: 54, to: 59 }]
      },
      {
        id: 'RXL-013', section: '區塊 C', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2027-01-08', week_key: 'RXL-W03', type: '逐日細檢', char_count: 120, target_reps: 3,
        summary: '第二品 60～65 頌｜放下親仇、懺除自性與佛制罪、誓不再犯',
        stanza_ranges: [{ ch: 2, from: 60, to: 65 }]
      },
      {
        id: 'RXL-W03', section: '區塊 C', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2027-01-09', end_date: '2027-01-10', date_label: '01/09～01/10', week_key: 'RXL-W03',
        type: '週末總檢', char_count: 1300, target_reps: 2,
        milestone: '區塊 C 與第二品全（1,300 字）喚醒完成',
        summary: '週末總檢（區塊 C／第二品全）｜先盲背區塊 C（660 字），再試著連貫第二品全（1,300 字）',
        stanza_ranges: [{ ch: 2, from: 1, to: 65 }]
      },

      // W3：區塊 D（第三品全）
      {
        id: 'RXL-014', section: '區塊 D', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2027-01-11', week_key: 'RXL-W04', type: '逐日細檢', char_count: 110, target_reps: 3,
        summary: '第三品 1～5 頌｜隨喜善行與果地、請轉法輪、請佛住世',
        stanza_ranges: [{ ch: 3, from: 1, to: 5 }]
      },
      {
        id: 'RXL-015', section: '區塊 D', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2027-01-12', week_key: 'RXL-W04', type: '逐日細檢', char_count: 160, target_reps: 3,
        summary: '第三品 6～13 頌｜迴向除苦、願成醫藥食藏、盡施身財與善根',
        stanza_ranges: [{ ch: 3, from: 6, to: 13 }]
      },
      {
        id: 'RXL-016', section: '區塊 D', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2027-01-13', week_key: 'RXL-W04', type: '逐日細檢', char_count: 160, target_reps: 3,
        summary: '第三品 14～21 頌｜見聞皆獲利、怨害長菩提、願作舟橋如意寶與資生因',
        stanza_ranges: [{ ch: 3, from: 14, to: 21 }]
      },
      {
        id: 'RXL-017', section: '區塊 D', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2027-01-14', week_key: 'RXL-W04', type: '逐日細檢', char_count: 120, target_reps: 3,
        summary: '第三品 22～27 頌｜正受願行菩提心、自慶生如來尊貴家族',
        stanza_ranges: [{ ch: 3, from: 22, to: 27 }]
      },
      {
        id: 'RXL-018', section: '區塊 D', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2027-01-15', week_key: 'RXL-W04', type: '逐日細檢', char_count: 120, target_reps: 3,
        summary: '第三品 28～33 頌｜甘露明月醍醐喻讚歎覺心、筵眾成佛樂',
        stanza_ranges: [{ ch: 3, from: 28, to: 33 }]
      },
      {
        id: 'RXL-W04', section: '區塊 D', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2027-01-16', end_date: '2027-01-17', date_label: '01/16～01/17', week_key: 'RXL-W04',
        type: '週末總檢', char_count: 670, target_reps: 2,
        milestone: '四大區塊首輪細檢全數完成！',
        summary: '週末總檢（區塊 D）｜連貫盲背第三品全（1～33 頌，670 字），標出卡頓頌',
        stanza_ranges: BLOCKS.D.ranges
      },

      // W4：卡關頌專修
      {
        id: 'RXL-019', section: '區塊 A', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2027-01-18', week_key: 'RXL-W05', type: '卡關專修', char_count: 180, target_reps: 5,
        summary: '第一品卡關頌專修｜第 18～26 頌願行功德與反問句、第 20 頌「如來自說故」',
        stanza_ranges: [{ ch: 1, from: 18, to: 26 }]
      },
      {
        id: 'RXL-020', section: '區塊 B', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2027-01-19', week_key: 'RXL-W05', type: '卡關專修', char_count: 240, target_reps: 5,
        summary: '第二品前半卡關頌專修｜第 2～5 頌無主物順序、第 15～21 頌供品次第、第 15 頌「於諸勝供處」、第 24 頌「匍伏」',
        stanza_ranges: [{ ch: 2, from: 2, to: 5 }, { ch: 2, from: 15, to: 21 }, { ch: 2, nums: [24] }]
      },
      {
        id: 'RXL-021', section: '區塊 C', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2027-01-20', week_key: 'RXL-W05', type: '卡關專修', char_count: 360, target_reps: 5,
        summary: '第二品後半卡關頌專修｜第 33～46 頌無常怖畏邏輯鏈、第 49～52 頌菩薩順序（普賢→文殊→觀音→虛空藏→地藏→金剛持）',
        stanza_ranges: [{ ch: 2, from: 33, to: 46 }, { ch: 2, from: 49, to: 52 }]
      },
      {
        id: 'RXL-022', section: '區塊 D', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2027-01-21', week_key: 'RXL-W05', type: '卡關專修', char_count: 110, target_reps: 5,
        summary: '第三品卡關頌專修｜第 3 頌（30 字）、第 28 頌（30 字）、第 31 頌（10 字）長短句節奏、第 8／32 頌「於諸」',
        stanza_ranges: [{ ch: 3, nums: [3, 8, 28, 31, 32] }]
      },
      {
        id: 'RXL-023', section: '全三品', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2027-01-22', week_key: 'RXL-W05', type: '卡關專修', char_count: 2690, target_reps: 2,
        summary: '個人標記斷點總複習｜切換至「首字提示」模式，將前四週易忘開頭的頌文快刷一遍',
        stanza_ranges: [{ ch: 1, from: 1, to: 36 }, { ch: 2, from: 1, to: 65 }, { ch: 3, from: 1, to: 33 }]
      },
      {
        id: 'RXL-W05', section: '全三品', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2027-01-23', end_date: '2027-01-24', date_label: '01/23～01/24', week_key: 'RXL-W05',
        type: '隨機抽背', char_count: 100, target_reps: 5,
        isRandomDrill: true,
        summary: '週末隨機抽背｜任選各段首句往後盲背 5 頌，測試不從頭也能接得上（可點下方「🎲 換一組隨機 5 頌」）',
        stanza_ranges: [{ ch: 1, from: 15, to: 19 }]
      },

      // W5：首輪全盲檢視
      {
        id: 'RXL-024', section: '區塊 A', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2027-01-25', week_key: 'RXL-W06', type: '全盲檢視', char_count: 720, target_reps: 2,
        summary: '首輪全盲檢視：區塊 A｜論緒＋第一品 1～36 頌（720 字）',
        stanza_ranges: BLOCKS.A.ranges
      },
      {
        id: 'RXL-025', section: '區塊 B', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2027-01-26', week_key: 'RXL-W06', type: '全盲檢視', char_count: 640, target_reps: 2,
        summary: '首輪全盲檢視：區塊 B｜第二品 1～32 頌（640 字）',
        stanza_ranges: BLOCKS.B.ranges
      },
      {
        id: 'RXL-026', section: '區塊 C', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2027-01-27', week_key: 'RXL-W06', type: '全盲檢視', char_count: 660, target_reps: 2,
        summary: '首輪全盲檢視：區塊 C｜第二品 33～65 頌（660 字）',
        stanza_ranges: BLOCKS.C.ranges
      },
      {
        id: 'RXL-027', section: '區塊 D', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2027-01-28', week_key: 'RXL-W06', type: '全盲檢視', char_count: 670, target_reps: 2,
        summary: '首輪全盲檢視：區塊 D｜第三品 1～33 頌（670 字）',
        stanza_ranges: BLOCKS.D.ranges
      },
      {
        id: 'RXL-028', section: '全三品', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2027-01-29', week_key: 'RXL-W06', type: '卡關專修', char_count: 2690, target_reps: 1,
        summary: '弱區補考日｜針對週一～四任一卡頓區塊重背並核對原文',
        stanza_ranges: [{ ch: 1, from: 1, to: 36 }, { ch: 2, from: 1, to: 65 }, { ch: 3, from: 1, to: 33 }]
      },
      {
        id: 'RXL-029', section: '區塊 A＋B', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2027-01-30', week_key: 'RXL-W06', type: '週末總檢', char_count: 1360, target_reps: 1,
        summary: '週末半篇連背（週六）｜區塊 A＋B（第一品全＋第二品前半，1,360 字）',
        stanza_ranges: [...BLOCKS.A.ranges, ...BLOCKS.B.ranges]
      },
      {
        id: 'RXL-030', section: '區塊 C＋D', stage: 1, stage_label: '階段一・喚醒抓漏',
        target_date: '2027-01-31', week_key: 'RXL-W06', type: '週末總檢', char_count: 1330, target_reps: 1,
        milestone: '階段一喚醒與抓漏圓滿完成！',
        summary: '週末半篇連背（週日）｜區塊 C＋D（第二品後半＋第三品全，1,330 字）',
        stanza_ranges: [...BLOCKS.C.ranges, ...BLOCKS.D.ranges]
      }
    ];
    stage1.forEach((s) => list.push(makeItem(s)));

    // ==================== 階段二：穩態循環保溫期（02/01 ～ 04/02） ====================
    // 除夕前第 1 輪（02/01～02/05）＋ 春節緩衝（02/06～02/14）＋ 年後 7 輪（02/15～04/02）
    const stage2Weeks = [
      { mon: '2027-02-01', round: 1, wkKey: 'RXL-S2-R1', note: '除夕前穩健完成第 1 輪保溫' },
      { mon: '2027-02-15', round: 2, wkKey: 'RXL-S2-R2', note: '年後保溫第 2 輪' },
      { mon: '2027-02-22', round: 3, wkKey: 'RXL-S2-R3', note: '保溫第 3 輪' },
      { mon: '2027-03-01', round: 4, wkKey: 'RXL-S2-R4', note: '保溫第 4 輪' },
      { mon: '2027-03-08', round: 5, wkKey: 'RXL-S2-R5', note: '保溫第 5 輪' },
      { mon: '2027-03-15', round: 6, wkKey: 'RXL-S2-R6', note: '保溫第 6 輪' },
      { mon: '2027-03-22', round: 7, wkKey: 'RXL-S2-R7', note: '保溫第 7 輪' },
      { mon: '2027-03-29', round: 8, wkKey: 'RXL-S2-R8', note: '保溫第 8 輪收尾，準備進入巡航期' }
    ];

    stage2Weeks.forEach((w, idx) => {
      const days = [
        { offset: 0, block: 'A', summary: '穩態保溫（第 ' + w.round + ' 輪）｜區塊 A：論緒＋第一品（遍禮佛佛子 ～ 歸敬彼樂源）' },
        { offset: 1, block: 'B', summary: '穩態保溫（第 ' + w.round + ' 輪）｜區塊 B：第二品前半（為持珍寶心 ～ 故祈速救護）' },
        { offset: 2, block: 'C', summary: '穩態保溫（第 ' + w.round + ' 輪）｜區塊 C：第二品後半（死神不足信 ～ 爾後誓不為）' },
        { offset: 3, block: 'D', summary: '穩態保溫（第 ' + w.round + ' 輪）｜區塊 D：第三品全（欣樂而隨喜 ～ 普願皆歡喜）' }
      ];
      days.forEach((d) => {
        const b = BLOCKS[d.block];
        list.push(makeItem({
          id: 'RXL-S2-R' + w.round + '-' + d.block,
          section: b.name,
          stage: 2,
          stage_label: '階段二・穩態保溫',
          target_date: addDays(w.mon, d.offset),
          week_key: w.wkKey,
          type: '保溫輪背',
          char_count: b.chars,
          target_reps: 1,
          summary: d.summary,
          stanza_ranges: b.ranges
        }));
      });
      // 週五卡關頌＋首句接龍快刷
      list.push(makeItem({
        id: 'RXL-S2-R' + w.round + '-F',
        section: '全三品',
        stage: 2,
        stage_label: '階段二・穩態保溫',
        target_date: addDays(w.mon, 4),
        week_key: w.wkKey,
        type: '隨機抽背',
        char_count: 100,
        target_reps: 3,
        isRandomDrill: true,
        milestone: w.round === 8 ? '完成 8 輪穩態循環保溫！' : undefined,
        summary: '當週卡關頌＋首句接龍快刷（' + w.note + '）｜週六～日留給《聽聞軌理》串背',
        stanza_ranges: [{ ch: 2, from: 30, to: 34 }]
      }));

      // 在第 1 輪之後插入春節緩衝期（02/06～02/14）
      if (idx === 0) {
        list.push(makeItem({
          id: 'RXL-CNY',
          section: '全三品',
          stage: 2,
          stage_label: '階段二・穩態保溫',
          target_date: '2027-02-06',
          end_date: '2027-02-14',
          date_label: '02/06～02/14',
          week_key: 'RXL-CNY',
          type: '春節緩衝',
          char_count: 2690,
          target_reps: 1,
          summary: '春節緩衝期｜不排硬性進度，出遊或空檔隨口默背或聽音檔保溫即可',
          stanza_ranges: [{ ch: 1, from: 1, to: 36 }, { ch: 2, from: 1, to: 65 }, { ch: 3, from: 1, to: 33 }]
        }));
      }
    });

    // ==================== 階段三：低頻巡航維護期（04/05 ～ 05/30，共 8 週） ====================
    const stage3Mondays = [
      '2027-04-05', '2027-04-12', '2027-04-19', '2027-04-26',
      '2027-05-03', '2027-05-10', '2027-05-17', '2027-05-24'
    ];
    stage3Mondays.forEach((mon, idx) => {
      const weekNum = idx + 1;
      const isOdd = weekNum % 2 === 1;
      const wkKey = 'RXL-S3-W' + weekNum;
      if (isOdd) {
        // 單數週：週一第一品全、週三第二品全、週五第三品全
        list.push(makeItem({
          id: wkKey + '-1', section: '區塊 A', stage: 3, stage_label: '階段三・低頻巡航',
          target_date: mon, week_key: wkKey, type: '整品巡航', char_count: 720, target_reps: 1,
          summary: '單數週巡航（W' + weekNum + '）｜第一品全（1～36 頌，720 字）',
          stanza_ranges: [{ ch: 1, from: 1, to: 36 }]
        }));
        list.push(makeItem({
          id: wkKey + '-2', section: '第二品全', stage: 3, stage_label: '階段三・低頻巡航',
          target_date: addDays(mon, 2), week_key: wkKey, type: '整品巡航', char_count: 1300, target_reps: 1,
          summary: '單數週巡航（W' + weekNum + '）｜第二品全（1～65 頌，1,300 字），重點打通 32→33 頌接縫（故祈速救護！→死神不足信）',
          stanza_ranges: [{ ch: 2, from: 1, to: 65 }]
        }));
        list.push(makeItem({
          id: wkKey + '-3', section: '區塊 D', stage: 3, stage_label: '階段三・低頻巡航',
          target_date: addDays(mon, 4), week_key: wkKey, type: '整品巡航', char_count: 670, target_reps: 1,
          summary: '單數週巡航（W' + weekNum + '）｜第三品全（1～33 頌，670 字）',
          stanza_ranges: [{ ch: 3, from: 1, to: 33 }]
        }));
      } else {
        // 雙數週：週二第一品＋第三品、週五第二品全
        list.push(makeItem({
          id: wkKey + '-1', section: '第一＋三品', stage: 3, stage_label: '階段三・低頻巡航',
          target_date: addDays(mon, 1), week_key: wkKey, type: '整品巡航', char_count: 1390, target_reps: 1,
          summary: '雙數週巡航（W' + weekNum + '）｜第一品＋第三品（1,390 字）',
          stanza_ranges: [{ ch: 1, from: 1, to: 36 }, { ch: 3, from: 1, to: 33 }]
        }));
        list.push(makeItem({
          id: wkKey + '-2', section: '第二品全', stage: 3, stage_label: '階段三・低頻巡航',
          target_date: addDays(mon, 4), week_key: wkKey, type: '整品巡航', char_count: 1300, target_reps: 1,
          milestone: weekNum === 8 ? '低頻巡航圓滿，準備進入六月主場衝刺！' : undefined,
          summary: '雙數週巡航（W' + weekNum + '）｜第二品全（1～65 頌，1,300 字）',
          stanza_ranges: [{ ch: 2, from: 1, to: 65 }]
        }));
      }
    });

    // ==================== 階段四：六月主場衝刺與驗收期（05/31 ～ 06/30） ====================
    const stage4 = [
      // 逐品細校週（05/31～06/06）
      { id: 'RXL-S4-01', section: '區塊 A', target_date: '2027-05-31', type: '逐品細校', char_count: 720, summary: '逐品細校週｜第一品全（盲背完逐句核對同義字替換）', stanza_ranges: [{ ch: 1, from: 1, to: 36 }] },
      { id: 'RXL-S4-02', section: '第二品全', target_date: '2027-06-01', type: '逐品細校', char_count: 1300, summary: '逐品細校週｜第二品全（專抓彼／其、諸／眾、於諸／放諸）', stanza_ranges: [{ ch: 2, from: 1, to: 65 }] },
      { id: 'RXL-S4-03', section: '區塊 D', target_date: '2027-06-02', type: '逐品細校', char_count: 670, summary: '逐品細校週｜第三品全（長短句與同義字細校）', stanza_ranges: [{ ch: 3, from: 1, to: 33 }] },
      { id: 'RXL-S4-04', section: '區塊 A', target_date: '2027-06-03', type: '逐品細校', char_count: 720, summary: '逐品細校週｜第一品全複檢（零停頓、零錯字）', stanza_ranges: [{ ch: 1, from: 1, to: 36 }] },
      { id: 'RXL-S4-05', section: '第二品全', target_date: '2027-06-04', type: '逐品細校', char_count: 1300, summary: '逐品細校週｜第二品全複檢（零停頓、零錯字）', stanza_ranges: [{ ch: 2, from: 1, to: 65 }] },
      { id: 'RXL-S4-06', section: '區塊 D', target_date: '2027-06-05', type: '逐品細校', char_count: 670, summary: '逐品細校週｜第三品全複檢（零停頓、零錯字）', stanza_ranges: [{ ch: 3, from: 1, to: 33 }] },
      { id: 'RXL-S4-07', section: '全三品', target_date: '2027-06-06', type: '卡關專修', char_count: 2690, summary: '逐品細校週｜週日錯字清單總複習', stanza_ranges: [{ ch: 1, from: 1, to: 36 }, { ch: 2, from: 1, to: 65 }, { ch: 3, from: 1, to: 33 }] },

      // 兩品連貫週（06/07～06/13）
      { id: 'RXL-S4-08', section: '第一＋二品', target_date: '2027-06-07', type: '兩品連貫', char_count: 2020, summary: '兩品連貫週｜第一＋第二品（101 頌，2,020 字），熟練跨品銜接（歸敬彼樂源！→為持珍寶心）', stanza_ranges: [{ ch: 1, from: 1, to: 36 }, { ch: 2, from: 1, to: 65 }] },
      { id: 'RXL-S4-09', section: '第二＋三品', target_date: '2027-06-08', type: '兩品連貫', char_count: 1970, summary: '兩品連貫週｜第二＋第三品（98 頌，1,970 字），熟練跨品銜接（爾後誓不為！→欣樂而隨喜）', stanza_ranges: [{ ch: 2, from: 1, to: 65 }, { ch: 3, from: 1, to: 33 }] },
      { id: 'RXL-S4-10', section: '第一＋二品', target_date: '2027-06-09', type: '兩品連貫', char_count: 2020, summary: '兩品連貫週｜第一＋第二品連背（克服第二品後半疲乏感）', stanza_ranges: [{ ch: 1, from: 1, to: 36 }, { ch: 2, from: 1, to: 65 }] },
      { id: 'RXL-S4-11', section: '第二＋三品', target_date: '2027-06-10', type: '兩品連貫', char_count: 1970, summary: '兩品連貫週｜第二＋第三品連背', stanza_ranges: [{ ch: 2, from: 1, to: 65 }, { ch: 3, from: 1, to: 33 }] },
      { id: 'RXL-S4-12', section: '第一＋二品', target_date: '2027-06-11', type: '兩品連貫', char_count: 2020, summary: '兩品連貫週｜第一＋第二品第三次連貫', stanza_ranges: [{ ch: 1, from: 1, to: 36 }, { ch: 2, from: 1, to: 65 }] },
      { id: 'RXL-S4-13', section: '第二＋三品', target_date: '2027-06-12', type: '兩品連貫', char_count: 1970, summary: '兩品連貫週｜第二＋第三品第三次連貫（週日休息）', stanza_ranges: [{ ch: 2, from: 1, to: 65 }, { ch: 3, from: 1, to: 33 }] },

      // 三品全串週（06/14～06/20）
      { id: 'RXL-S4-14', section: '全三品', target_date: '2027-06-14', end_date: '2027-06-20', date_label: '06/14～06/20', type: '三品全串', char_count: 2690, target_reps: 4, milestone: '4 次三品全串無卡頓達標！', summary: '三品全串週｜每 1～2 天不中斷連背一～三品全篇（134 頌，2,690 字），建立穩定平順語速', stanza_ranges: [{ ch: 1, from: 1, to: 36 }, { ch: 2, from: 1, to: 65 }, { ch: 3, from: 1, to: 33 }] },

      // 全真模擬驗收（06/21～06/30）
      { id: 'RXL-S4-15', section: '全三品', target_date: '2027-06-21', end_date: '2027-06-30', date_label: '06/21～06/30', type: '模擬驗收', char_count: 2690, target_reps: 4, milestone: '《入行論》一～三品六月底穩穩結案！', summary: '全真模擬驗收｜安排 3～4 次不看書計時錄音（單品測驗＋三品連貫測驗），將殘留倒字漏頌歸零', stanza_ranges: [{ ch: 1, from: 1, to: 36 }, { ch: 2, from: 1, to: 65 }, { ch: 3, from: 1, to: 33 }] }
    ];
    stage4.forEach((s) => list.push(makeItem({
      stage: 4,
      stage_label: '階段四・六月衝刺',
      week_key: 'RXL-S4',
      target_reps: s.target_reps || 1,
      ...s
    })));

    return list;
  }

  const SCHEDULES = buildSchedules();

  return {
    BOOK_ID,
    BOOK_NAME,
    TARGET_DATE,
    CHAPTER_NAMES,
    STANZAS,
    BLOCKS,
    SCHEDULES,
    getStanzasByRanges
  };
})();
