"""Build the full 4-subject Wangdao-aligned 408 syllabus with fine-grained sub-points.

Generates knowledge/syllabus_408.json and validates every concept_ref and cross_edge.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
CONCEPTS_MANIFEST = REPO_ROOT / "knowledge" / "concepts" / "manifest.json"
OUT_SYLLABUS = REPO_ROOT / "knowledge" / "syllabus_408.json"


def sp(sp_id: str, name: str, feynman: bool = True, anchor: str = "") -> dict:
    item = {"id": sp_id, "name": name, "feynman_worthy": feynman}
    if anchor:
        item["textbook_anchor"] = anchor
    return item


CHAPTERS = [
    # ===================== 数据结构 (DS) =====================
    {
        "id": "ds_01_intro",
        "subject": "DS",
        "chapter": "第一章 绪论",
        "title": "数据结构基本概念与时空复杂度",
        "wangdao_scope": "逻辑/物理结构、ADT、大 O 渐近阶、频度方程与递归栈空间",
        "textbook_depth": "严蔚敏第3版算法渐近上界推导、递推式主定理直觉与递归工作栈空间界定",
        "concept_ref": "ds-01-complexity",
        "cross_links": ["co_01_intro"],
        "sub_points": [
            sp("ds_01_concept_adt", "逻辑结构与存储结构辨析", False),
            sp("ds_01_time_complexity", "循环与递推时间复杂度推导", True),
            sp("ds_01_space_complexity", "辅助空间与递归栈空间分析", True),
        ],
    },
    {
        "id": "ds_02_linear_list",
        "subject": "DS",
        "chapter": "第二章 线性表",
        "title": "顺序表与各类链表操作",
        "wangdao_scope": "顺序表插入删除均摊、单/双/循环/静态链表指针断链与合并逆置",
        "textbook_depth": "头结点统一边界机制、快慢指针找中点/判环与原地就地逆置指针不变量",
        "concept_ref": "ds-02-linear-list",
        "cross_links": ["co_03_cache"],
        "sub_points": [
            sp("ds_02_seq_list", "顺序表随机存取与平均移动次数", False),
            sp("ds_02_linked_ops", "单/双/循环链表增删与断链防丢", True),
            sp("ds_02_linked_algo", "链表快慢指针、原地逆置与归并", True),
        ],
    },
    {
        "id": "ds_03_stack_queue",
        "subject": "DS",
        "chapter": "第三章 栈、队列和数组",
        "title": "栈、循环队列、表达式与矩阵压缩",
        "wangdao_scope": "卡特兰合法出栈序、循环队列判空满、后缀表达式求值、特殊矩阵压缩",
        "textbook_depth": "函数调用递归工作栈本质、中缀转后缀算符优先级栈机、二维数组行/列优先地址映射",
        "concept_ref": "ds-03-stack-queue-array",
        "cross_links": ["co_04_isa", "co_03_cache"],
        "sub_points": [
            sp("ds_03_stack_catalan", "栈与卡特兰合法出栈序列", True),
            sp("ds_03_circular_queue", "循环队列判空判满与链队边界", True),
            sp("ds_03_expr_eval", "中缀转后缀与后缀表达式求值", True),
            sp("ds_03_matrix_compress", "对称/三角/三对角矩阵压缩映射", False),
        ],
    },
    {
        "id": "ds_04_string_kmp",
        "subject": "DS",
        "chapter": "第四章 串",
        "title": "串存储与 KMP 模式匹配",
        "wangdao_scope": "朴素匹配复杂度、next 数组与改进 nextval 手算走查",
        "textbook_depth": "严蔚敏 1-based 口径下最长相等前后缀推导与消除主串指针回溯的因果机理",
        "concept_ref": "ds-04-kmp",
        "cross_links": [],
        "sub_points": [
            sp("ds_04_kmp_next", "KMP 失配不回溯与 next 数组手算", True),
            sp("ds_04_kmp_nextval", "nextval 消除冗余比较机理", True),
        ],
    },
    {
        "id": "ds_05_binary_tree",
        "subject": "DS",
        "chapter": "第五章 树与二叉树",
        "title": "二叉树性质、遍历与线索二叉树",
        "wangdao_scope": "完全二叉树计数、四种遍历与序列重构、非递归栈轨迹、线索二叉树前驱后继",
        "textbook_depth": "n+1 空链域复用机理、非递归后序栈保祖先链、先/后序线索树无双亲指针的局限",
        "concept_ref": "ds-05-binary-tree",
        "cross_links": ["ds_03_stack_queue"],
        "sub_points": [
            sp("ds_05_bt_props", "二叉树度方程与完全二叉树计数", True),
            sp("ds_05_bt_traverse", "四种遍历、非递归栈与唯一重构", True),
            sp("ds_05_bt_threaded", "中/先/后序线索二叉树前驱后继", True),
        ],
    },
    {
        "id": "ds_05_tree_forest",
        "subject": "DS",
        "chapter": "第五章 树与二叉树",
        "title": "树与森林转换、哈夫曼树与并查集",
        "wangdao_scope": "孩子兄弟表示法转换、树/森林遍历等价、哈夫曼 WPL 与前缀码、并查集",
        "textbook_depth": "森林与二叉树先/中/后序映射关系、k 叉哈夫曼补虚叶条件、并查集按秩合并与路径压缩",
        "concept_ref": "ds-06-tree-forest-huffman-uf",
        "cross_links": ["ds_06_graph_algo"],
        "sub_points": [
            sp("ds_05_forest_conv", "树/森林与二叉树转换及遍历映射", True),
            sp("ds_05_huffman", "哈夫曼树 WPL、前缀编码与虚叶补齐", True),
            sp("ds_05_union_find", "并查集按大小合并与路径压缩", True),
        ],
    },
    {
        "id": "ds_06_graph_basic",
        "subject": "DS",
        "chapter": "第六章 图",
        "title": "图存储结构与 BFS/DFS 遍历",
        "wangdao_scope": "邻接矩阵/邻接表/十字链表/邻接多重表复杂度、BFS 无权最短路与 DFS 生成树",
        "textbook_depth": "存储结构对边查询/度统计/遍历时间复杂度的根本制约与连通分量判定",
        "concept_ref": "ds-07-graph-storage-traversal",
        "cross_links": ["ds_05_binary_tree"],
        "sub_points": [
            sp("ds_06_graph_storage", "四种图存储结构与复杂度权衡", True),
            sp("ds_06_graph_bfs_dfs", "BFS/DFS 生成树、连通性与判环", True),
        ],
    },
    {
        "id": "ds_06_graph_algo",
        "subject": "DS",
        "chapter": "第六章 图",
        "title": "最小生成树、最短路径、拓扑与关键路径",
        "wangdao_scope": "Prim/Kruskal、Dijkstra/Floyd、AOV 拓扑排序与 AOE 关键路径计算",
        "textbook_depth": "贪心切分定理与 MST 唯一性、Dijkstra 遇负权边失效反例、ve/vl 递推与加速工期条件",
        "concept_ref": "ds-08-graph-algorithms",
        "cross_links": ["cn_04_routing"],
        "sub_points": [
            sp("ds_06_mst", "Prim 与 Kruskal 最小生成树", True),
            sp("ds_06_shortest_path", "Dijkstra 负权失效与 Floyd 动态规划", True),
            sp("ds_06_topo_aoe", "AOV 拓扑排序与 AOE 关键路径", True),
        ],
    },
    {
        "id": "ds_07_search_bst_avl",
        "subject": "DS",
        "chapter": "第七章 查找",
        "title": "折半/分块查找、BST 与 AVL 平衡树",
        "wangdao_scope": "折半判定树形状与 ASL、分块查找最优块长、BST 删除、AVL 四种旋转",
        "textbook_depth": "折半判定树向上/向下取整形态差异、AVL 最小失衡子树旋转不变量与高度下界",
        "concept_ref": "ds-09-search-linear-bst-avl",
        "cross_links": ["ds_05_binary_tree"],
        "sub_points": [
            sp("ds_07_binary_block", "顺序、折半判定树与分块查找 ASL", True),
            sp("ds_07_bst_ops", "BST 构造、删除与退化边界", True),
            sp("ds_07_avl_rotate", "AVL LL/RR/LR/RL 旋转与最小结点数", True),
        ],
    },
    {
        "id": "ds_07_rbt_btree_hash",
        "subject": "DS",
        "chapter": "第七章 查找",
        "title": "红黑树、B/B+树与散列表 ASL",
        "wangdao_scope": "红黑树五性质与插入调整、m 阶 B/B+ 树高度与分裂合并、散列冲突与成功/失败 ASL",
        "textbook_depth": "弱平衡与插入至多2旋权衡、严书 B+ 树 c=k 口径、开放定址失败 ASL 分母锁死 p 而非表长",
        "concept_ref": "ds-10-rbt-btree-hash",
        "cross_links": ["os_04_file_alloc", "cn_04_ipv4_cidr"],
        "sub_points": [
            sp("ds_07_rbt", "红黑树五条铁律、黑高与插入调整", True),
            sp("ds_07_btree_bplus", "B 树高度/分裂与 B+ 树结构差异", True),
            sp("ds_07_hash_asl", "散列冲突、逻辑删除与成功/失败 ASL", True),
        ],
    },
    {
        "id": "ds_08_internal_sort",
        "subject": "DS",
        "chapter": "第八章 排序",
        "title": "八大内部排序与堆应用",
        "wangdao_scope": "插排/希尔/冒泡/快排/选择/堆排/归并/基数的复杂度、稳定性、趟数特征与 Top-K",
        "textbook_depth": "快排划分枢轴位置不变量、建堆 O(n) 证明与堆删下滤、稳定性由比较交换跨度决定",
        "concept_ref": "ds-11-internal-sort",
        "cross_links": ["ds_05_binary_tree"],
        "sub_points": [
            sp("ds_08_insert_shell", "直接/折半插入与希尔排序", False),
            sp("ds_08_quick_sort", "快速排序划分特征与最坏退化", True),
            sp("ds_08_heap_sort", "建堆、堆调整与 Top-K 应用", True),
            sp("ds_08_merge_radix", "归并/基数排序与八大排序综合对比", True),
        ],
    },
    {
        "id": "ds_08_external_sort",
        "subject": "DS",
        "chapter": "第八章 排序",
        "title": "外部排序：置换选择、败者树与最佳归并树",
        "wangdao_scope": "归并趟数与磁盘 I/O 次数、置换-选择生成初始归并段、k 路败者树与虚段补齐",
        "textbook_depth": "外存瓶颈下为何要拉长初始归并段并增 k 路归并、败者树仅父路径 log2(k) 比较机理",
        "concept_ref": "ds-12-external-sort",
        "cross_links": ["os_05_disk_sched"],
        "sub_points": [
            sp("ds_08_ext_io", "多路归并趟数与外存读写 I/O 计算", True),
            sp("ds_08_loser_tree", "置换-选择排序与败者树重构", True),
            sp("ds_08_opt_merge", "最佳归并树与虚段补齐公式", True),
        ],
    },
    # ===================== 计算机组成原理 (CO) =====================
    {
        "id": "co_01_intro",
        "subject": "CO",
        "chapter": "第一章 计算机系统概述",
        "title": "系统层次结构与性能指标",
        "wangdao_scope": "冯·诺依曼结构、编译汇编链接、CPU 时间/CPI/主频/MIPS/基准程序",
        "textbook_depth": "透明性概念、指令数×CPI×时钟周期的协同权衡与 Amdahl 定律直觉",
        "concept_ref": "co-01-system-perf",
        "cross_links": ["ds_01_intro"],
        "sub_points": [
            sp("co_01_arch", "冯·诺依曼结构与计算机系统层次", False),
            sp("co_01_perf_metrics", "CPU 执行时间、CPI 与吞吐率计算", True),
        ],
    },
    {
        "id": "co_02_integer",
        "subject": "CO",
        "chapter": "第二章 数据的表示和运算",
        "title": "定点数编码、大小端与边界对齐",
        "wangdao_scope": "原/反/补/移码范围与转换、无符号/有符号 C 强转、大端小端、结构体边界对齐",
        "textbook_depth": "补码模运算本质、零扩展 vs 符号扩展硬件线路、按字边界对齐削减访存次数的物理理由",
        "concept_ref": "co-02-integer-encoding",
        "cross_links": ["co_04_isa"],
        "sub_points": [
            sp("co_02_code_range", "原/反/补/移码转换与表示范围", True),
            sp("co_02_c_cast_ext", "C 整型强转、截断与符号/零扩展", True),
            sp("co_02_endian_align", "大端小端字节序与结构体边界对齐", True),
        ],
    },
    {
        "id": "co_02_ieee754",
        "subject": "CO",
        "chapter": "第二章 数据的表示和运算",
        "title": "IEEE 754 浮点数与精度边界",
        "wangdao_scope": "单/双精度位切分、偏置值 127、规格化/非规格化/±0/±∞/NaN、int 与 float 精度转换",
        "textbook_depth": "非规格化数阶码为何取 -126 实现渐进下溢、24 位有效尾数决定 int 转 float 精度丢失边界",
        "concept_ref": "co-03-ieee754",
        "cross_links": ["co_02_alu"],
        "sub_points": [
            sp("co_02_float_format", "IEEE 754 规格化数与真值互转", True),
            sp("co_02_float_special", "非规格化数、渐进下溢与 5 类特例", True),
            sp("co_02_int_float_cast", "int / float / double 转换精度陷阱", True),
        ],
    },
    {
        "id": "co_02_alu",
        "subject": "CO",
        "chapter": "第二章 数据的表示和运算",
        "title": "ALU、标志位、乘除法与浮点运算",
        "wangdao_scope": "先行进位 CLA、OF/CF/ZF/SF 硬件生成、补码一位乘/除、浮点对阶规格化与舍入",
        "textbook_depth": "加法器不区分有无符号而由标志位区分溢出/借位、GRS 附加位与就近舍入到偶数",
        "concept_ref": "co-04-alu-arithmetic",
        "cross_links": ["co_02_ieee754"],
        "sub_points": [
            sp("co_02_alu_flags", "补码加减器与 OF/CF/SF/ZF 标志逻辑", True),
            sp("co_02_mul_div", "定点移位乘除法与 Booth 算法", True),
            sp("co_02_float_op", "浮点对阶、规格化、溢出与舍入", True),
        ],
    },
    {
        "id": "co_03_main_mem",
        "subject": "CO",
        "chapter": "第三章 存储系统",
        "title": "主存芯片、扩展、多体交叉、校验与 SSD",
        "wangdao_scope": "SRAM/DRAM 特性与刷新、行列地址复用、字位扩展、低位交叉带宽与冲突、海明码/CRC、SSD 磨损均衡",
        "textbook_depth": "DRAM 破坏性读出与电容漏电刷新、低位交叉 m>=T/τ 流水条件与冲突窗口、FTL 透明管理异地写",
        "concept_ref": "co-05-ram-ssd-ecc",
        "cross_links": ["co_03_cache", "os_05_disk_sched"],
        "sub_points": [
            sp("co_03_sram_dram", "SRAM/DRAM 对比、刷新与地址复用", True),
            sp("co_03_mem_expand", "字位扩展与低位多体交叉带宽冲突", True),
            sp("co_03_ecc_hamming", "码距、海明码纠错与 CRC 校验", True),
            sp("co_03_ssd_ftl", "Flash/SSD 页写块擦与 FTL 磨损均衡", True),
        ],
    },
    {
        "id": "co_03_cache",
        "subject": "CO",
        "chapter": "第三章 存储系统",
        "title": "高速缓冲存储器 Cache",
        "wangdao_scope": "局部性原理、三种地址映射、总容量与控制位计算、替换算法、写策略与数组访问命中率",
        "textbook_depth": "组相联并行比较器硬件面积功耗权衡、回写脏块在读/写缺失替换时的写回触发时机、二维数组步长引发的冲突颠簸与按字/按字节编址差异",
        "concept_ref": "co-06-cache-mapping",
        "textbook_ref": "co_yuan_ch07_5",
        "cross_links": ["os_03_vm", "cross_01_vm_tlb_cache", "cross_04_c_hardware"],
        "sub_points": [
            sp("co_03_cache_locality", "局部性原理与存储层次效能", False, "co_yuan_ch07_5_1"),
            sp("co_03_cache_map", "三种映射与物理地址切分", True, "co_yuan_ch07_5_3"),
            sp("co_03_cache_size", "Cache 总容量与控制位口径", True, "co_yuan_ch07_5_3"),
            sp("co_03_cache_replace", "替换算法（LRU/FIFO/随机）与抖动", True, "co_yuan_ch07_5_4"),
            sp("co_03_cache_write", "写直达/回写策略与脏块写回时机", True, "co_yuan_ch07_5_5"),
            sp("co_03_cache_array_hit", "二维数组步长局部性与命中率精算", True, "co_yuan_ch07_5_1"),
        ],
    },
    {
        "id": "co_04_isa",
        "subject": "CO",
        "chapter": "第四章 指令系统",
        "title": "指令格式、寻址方式与 C 语言机器级表示",
        "wangdao_scope": "扩展操作码、十种寻址方式与 PC 相对转移、x86/MIPS/RISC-V 汇编、过程调用栈帧",
        "textbook_depth": "PC 自动增量时机决定相对寻址偏移基准、变址与基址的软硬件分工、ebp/esp 栈帧与返回地址布局",
        "concept_ref": "co-07-isa-c-machine",
        "cross_links": ["ds_03_stack_queue", "co_05_cpu_datapath"],
        "sub_points": [
            sp("co_04_isa_format", "定长/扩展操作码与 RISC vs CISC", True),
            sp("co_04_addressing", "寻址方式与 PC 相对偏移计算", True),
            sp("co_04_c_asm_stack", "C 控制流与函数调用栈帧机器级表示", True),
        ],
    },
    {
        "id": "co_05_cpu_datapath",
        "subject": "CO",
        "chapter": "第五章 中央处理器",
        "title": "CPU 数据通路、控制器与异常响应",
        "wangdao_scope": "单总线/专用通路指令周期微操作、硬布线 vs 微程序控制器、控存容量、硬件异常中断响应",
        "textbook_depth": "数据通路组合逻辑 vs 时序元件边界、微指令水平直接编码与字段直接编码、关中断与保存 PC/PSW 硬件流程",
        "concept_ref": "co-08-cpu-datapath-ctrl",
        "cross_links": ["os_01_intro_syscall", "co_05_pipeline"],
        "sub_points": [
            sp("co_05_datapath", "指令周期与单/多周期数据通路", True),
            sp("co_05_ctrl_unit", "硬布线与微程序编码及控存计算", True),
            sp("co_05_exception_hw", "硬件异常与中断响应流程", True),
        ],
    },
    {
        "id": "co_05_pipeline",
        "subject": "CO",
        "chapter": "第五章 中央处理器",
        "title": "五段指令流水线与三大冒险",
        "wangdao_scope": "IF/ID/EX/MEM/WB 段间锁存器、吞吐率加速比、结构/数据/控制冒险、旁路转发与 Load-Use 气泡",
        "textbook_depth": "段间锁存器隔绝各段组合延迟、为何 Load-Use 即使有转发也必须停顿 1 拍、分支延迟与动态预测开销",
        "concept_ref": "co-09-pipeline-hazards",
        "cross_links": ["co_05_multicore", "cross_04_c_hardware"],
        "sub_points": [
            sp("co_05_pipe_basic", "五段流水线时空图与性能计算", True),
            sp("co_05_pipe_data_hazard", "RAW 数据冒险、旁路转发与 Load-Use", True),
            sp("co_05_pipe_ctrl_hazard", "结构冒险、控制冒险与分支预测", True),
        ],
    },
    {
        "id": "co_05_multicore",
        "subject": "CO",
        "chapter": "第五章 中央处理器",
        "title": "超标量、动态调度、多核与 SIMD",
        "wangdao_scope": "超标量多发射 CPI<1、Flynn 分类、SMT 硬件多线程、SMP/NUMA 与多核 Cache 一致性",
        "textbook_depth": "硬件多线程与 OS 线程的本质分层、多核私有 L1 Cache 引发一致性问题与 MESI 直觉",
        "concept_ref": "co-10-multicore-simd",
        "cross_links": ["co_03_cache", "os_02_process_thread"],
        "sub_points": [
            sp("co_05_superscalar", "超标量、乱序发射与 Flynn 分类", False),
            sp("co_05_smt_smp", "硬件多线程 SMT 与多核 SMP 架构", True),
        ],
    },
    {
        "id": "co_06_bus_interrupt",
        "subject": "CO",
        "chapter": "第六章 总线与 I/O 系统",
        "title": "总线性能、I/O 接口与多重中断屏蔽",
        "wangdao_scope": "总线定时与带宽计算、I/O 独立编址 vs 统一编址、中断响应条件、中断屏蔽字嵌套轨迹",
        "textbook_depth": "同步/异步定时与突发传输有效带宽、袁春风表 8.1 屏蔽字 0/1 极性与 408 常见极性双口径辨析",
        "concept_ref": "co-11-bus-io-interrupt",
        "cross_links": ["co_07_dma", "cross_02_io_interrupt"],
        "sub_points": [
            sp("co_06_bus_perf", "总线仲裁、定时方式与突发带宽计算", True),
            sp("co_06_io_addr", "I/O 接口编址与中断响应条件", True),
            sp("co_06_nested_irq", "多重中断与中断屏蔽字嵌套轨迹", True),
        ],
    },
    {
        "id": "co_07_dma",
        "subject": "CO",
        "chapter": "第六章 总线与 I/O 系统",
        "title": "DMA 控制器与三种 I/O 方式综合对比",
        "wangdao_scope": "DMA 周期挪用、预处理/成块传送/后处理中断三阶段、程序查询/中断/DMA 的 CPU 占比精算",
        "textbook_depth": "DMA 仅在块首尾惊动 CPU 而数据期挪用总线周期，为何磁盘类高速块设备必须用 DMA",
        "concept_ref": "co-12-dma-io-compare",
        "cross_links": ["os_05_io_buffer", "cross_02_io_interrupt"],
        "sub_points": [
            sp("co_07_dma_mech", "DMA 控制器工作三阶段与周期挪用", True),
            sp("co_07_io_cpu_ratio", "程序查询/中断/DMA CPU 时间占比计算", True),
        ],
    },
    # ===================== 操作系统 (OS) =====================
    {
        "id": "os_01_intro_syscall",
        "subject": "OS",
        "chapter": "第一章 计算机系统概述",
        "title": "OS 特征、双态切换、中断异常与系统调用",
        "wangdao_scope": "并发共享虚拟异步、内核态与用户态、特权指令、陷入指令 Trap 与系统调用流程、宏内核/微内核",
        "textbook_depth": "用户态切内核态的唯一硬件入口机制、库函数与系统调用边界、异常 Fault/Trap/Abort 返回地址差异",
        "concept_ref": "os-01-intro-syscall",
        "cross_links": ["co_05_cpu_datapath", "cross_02_io_interrupt"],
        "sub_points": [
            sp("os_01_features", "OS 四大特征与内核架构对比", False),
            sp("os_01_dual_mode", "用户态/内核态切换与特权指令边界", True),
            sp("os_01_syscall_trap", "中断/异常分类与系统调用执行链路", True),
        ],
    },
    {
        "id": "os_02_process_thread",
        "subject": "OS",
        "chapter": "第二章 进程与线程",
        "title": "PCB、进程状态转换、IPC 与线程模型",
        "wangdao_scope": "PCB 唯一存在标志、五态/七态挂起合法转换、管道/消息/共享内存 IPC、ULT vs KLT 线程模型",
        "textbook_depth": "阻塞不能直达运行态的调度逻辑、用户级线程一阻塞全进程阻塞的内核可见性根因",
        "concept_ref": "os-02-process-thread",
        "cross_links": ["co_05_multicore"],
        "sub_points": [
            sp("os_02_proc_state", "PCB 与进程五态/挂起状态合法转换", True),
            sp("os_02_ipc", "共享内存、消息传递与管道通信", False),
            sp("os_02_thread_model", "用户级线程 ULT vs 内核级线程 KLT", True),
        ],
    },
    {
        "id": "os_02_sync_pv",
        "subject": "OS",
        "chapter": "第二章 进程与线程",
        "title": "互斥机制、PV 信号量、管程与条件变量",
        "wangdao_scope": "同步四准则、Peterson/TSL/Swap 忙等分析、记录型信号量含义、PV 防死锁编码、管程与条件变量",
        "textbook_depth": "信号量无所有权 vs 互斥锁有所有权、交换 P 顺序死锁 vs 交换 V 不死锁、条件变量为何必须配 while 防虚假唤醒",
        "concept_ref": "os-03-sync-pv-monitor",
        "cross_links": ["os_02_deadlock"],
        "sub_points": [
            sp("os_02_mutex_hw_sw", "四准则与软硬件互斥（让权等待辨析）", True),
            sp("os_02_sem_pv", "记录型信号量数值含义与 PV 顺序铁律", True),
            sp("os_02_monitor_cv", "管程与互斥锁/条件变量（while 铁律）", True),
        ],
    },
    {
        "id": "os_02_cpu_sched",
        "subject": "OS",
        "chapter": "第二章 进程与线程",
        "title": "处理机调度层次与六大调度算法",
        "wangdao_scope": "高级/中级/低级调度、FCFS/SJF/SRTF/HRRN/RR/多级反馈队列、周转与带权周转时间计算",
        "textbook_depth": "抢占式触发时机、不能发生进程调度的临界场景、汤书固定循环表 RR 与 408 标准 FIFO RR 双口径差异",
        "concept_ref": "os-04-cpu-scheduling",
        "cross_links": ["os_02_process_thread"],
        "sub_points": [
            sp("os_02_sched_level", "三级调度与不可调度时机", False),
            sp("os_02_sched_algo", "六大 CPU 调度算法甘特图与饥饿特性", True),
            sp("os_02_sched_metrics", "周转/带权周转/响应时间精算", True),
        ],
    },
    {
        "id": "os_02_deadlock",
        "subject": "OS",
        "chapter": "第二章 进程与线程",
        "title": "死锁四条件、预防、银行家算法与检测",
        "wangdao_scope": "死锁四个必要条件、最小无死锁资源数、安全状态与银行家算法矩阵走查、资源分配图化简",
        "textbook_depth": "不安全状态并非必然死锁但死锁必属不安全状态、银行家预分配试探回滚逻辑",
        "concept_ref": "os-05-deadlock",
        "cross_links": ["os_02_sync_pv"],
        "sub_points": [
            sp("os_02_dl_cond", "死锁四必要条件与最小资源数公式", True),
            sp("os_02_banker", "安全序列与银行家算法矩阵走查", True),
            sp("os_02_dl_detect", "资源分配图化简与死锁检测解除", True),
        ],
    },
    {
        "id": "os_03_mem_basic",
        "subject": "OS",
        "chapter": "第三章 内存管理",
        "title": "链接装入、连续分区与基本分页/分段",
        "wangdao_scope": "静态/动态链接与重定位、FF/BF/WF/NF 动态分区碎片、基本分页/多级页表/快表 EAT、分段保护",
        "textbook_depth": "分页一维透明无外碎片 vs 分段二维逻辑保护无内碎片、多级页表按需常驻削减页表连续内存占用",
        "concept_ref": "os-06-mem-partition-page",
        "cross_links": ["os_03_vm"],
        "sub_points": [
            sp("os_03_link_alloc", "链接装入重定位与动态分区 FF/BF/WF", True),
            sp("os_03_paging_pt", "基本分页、多级页表大小与地址变换", True),
            sp("os_03_seg_compare", "基本分段、段页式与内外碎片对比", True),
        ],
    },
    {
        "id": "os_03_vm",
        "subject": "OS",
        "chapter": "第三章 内存管理",
        "title": "请求分页、页面置换、工作集与抖动",
        "wangdao_scope": "缺页中断特征、最小物理块数决定因素、OPT/FIFO/LRU/改进型 CLOCK、Belady 异常、工作集与抖动",
        "textbook_depth": "缺页属内中断 Fault 阻塞进程且返回重执原指令、缺页次数≠置换次数、固定分配不能配全局置换、治抖动治本途径",
        "concept_ref": "os-07-vm-replacement",
        "cross_links": ["co_03_cache", "cross_01_vm_tlb_cache", "cross_04_c_hardware"],
        "sub_points": [
            sp("os_03_vm_tlb", "请求分页、TLB 快表与缺页中断机理", True),
            sp("os_03_vm_replace", "OPT/FIFO/LRU/改进型 CLOCK 与 Belady", True),
            sp("os_03_vm_thrash", "驻留集策略、工作集与系统抖动", True),
        ],
    },
    {
        "id": "os_04_file_dir",
        "subject": "OS",
        "chapter": "第四章 文件管理",
        "title": "文件结构、目录、FCB/inode 与链接",
        "wangdao_scope": "文件逻辑结构、目录检索 I/O 优化、FCB 与 inode 分离、硬链接 vs 软链接、两级打开文件表",
        "textbook_depth": "目录项瘦身仅留文件名+inode号为何大幅削减平均访盘次数、多进程共享文件偏移指针位置差异",
        "concept_ref": "os-08-file-structure-dir",
        "cross_links": ["os_04_file_alloc"],
        "sub_points": [
            sp("os_04_fcb_inode", "目录检索、FCB 与 inode 分离 I/O 计算", True),
            sp("os_04_hard_soft_link", "硬链接引用计数 vs 软链接符号路径", True),
            sp("os_04_open_table", "系统/进程两级打开文件表与偏移共享", True),
        ],
    },
    {
        "id": "os_04_file_alloc",
        "subject": "OS",
        "chapter": "第四章 文件管理",
        "title": "外存混合索引分配、空闲空间、VFS 与挂载",
        "wangdao_scope": "连续/链式/索引分配对比、UNIX 多级混合索引最大文件计算、位示图与成组链接法、VFS 与文件系统挂载",
        "textbook_depth": "多级混合索引寻址随机访问盘块次数精算、VFS 屏蔽底层文件系统差异的四大对象与挂载点覆盖机理",
        "concept_ref": "os-09-file-alloc-vfs",
        "cross_links": ["ds_07_rbt_btree_hash", "cross_03_ds_os_cn"],
        "sub_points": [
            sp("os_04_mixed_index", "外存分配与 UNIX 多级混合索引计算", True),
            sp("os_04_free_space", "空闲表、位示图与成组链接法", True),
            sp("os_04_vfs_mount", "VFS 虚拟文件系统与文件系统挂载", True),
        ],
    },
    {
        "id": "os_05_disk_sched",
        "subject": "OS",
        "chapter": "第五章 输入/输出管理",
        "title": "磁盘结构、存取时间与磁盘调度算法",
        "wangdao_scope": "寻道/旋转延迟/传输时间、FCFS/SSTF/SCAN/C-SCAN/LOOK 寻道距离、扇区交叉编号",
        "textbook_depth": "汤书 SCAN/CSCAN 实为 LOOK/C-LOOK 的口径辨析、交叉编号消除错失下一扇区整圈等待的物理机制",
        "concept_ref": "os-10-disk-scheduling",
        "cross_links": ["co_03_main_mem", "ds_08_external_sort"],
        "sub_points": [
            sp("os_05_disk_time", "磁盘物理结构、存取时间与交叉编号", True),
            sp("os_05_disk_algo", "五大磁盘调度算法与 SCAN/LOOK 口径", True),
        ],
    },
    {
        "id": "os_05_io_buffer",
        "subject": "OS",
        "chapter": "第五章 输入/输出管理",
        "title": "I/O 软件层次、缓冲计算与 SPOOLing",
        "wangdao_scope": "I/O 四层软件栈、设备独立性映射、单缓冲/双缓冲处理时间精算、SPOOLing 假脱机系统",
        "textbook_depth": "单缓冲 max(C,T)+M 与双缓冲 max(C+M,T) 离散事件流水重叠机理、SPOOLing 磁盘井化独占为共享",
        "concept_ref": "os-11-io-buffer-spooling",
        "cross_links": ["co_07_dma", "cross_02_io_interrupt"],
        "sub_points": [
            sp("os_05_io_layers", "I/O 软件四层次与设备独立性", False),
            sp("os_05_io_buf_calc", "单缓冲与双缓冲并行时间精确计算", True),
            sp("os_05_spooling", "SPOOLing 假脱机原理与高速缓存辨析", True),
        ],
    },
    # ===================== 计算机网络 (CN) =====================
    {
        "id": "cn_01_intro",
        "subject": "CN",
        "chapter": "第一章 计算机网络体系结构",
        "title": "体系结构、参考模型与时延性能计算",
        "wangdao_scope": "五层/OSI/TCP-IP 模型与 PDU 封装、电路/报文/分组交换、四大时延与时延带宽积",
        "textbook_depth": "分组交换流水并行的端到端总时延推导、协议水平对等与服务垂直接口的严格区分",
        "concept_ref": "cn-01-arch-perf",
        "cross_links": ["cn_02_physical"],
        "sub_points": [
            sp("cn_01_models", "参考模型分层职责、封装与服务/协议", False),
            sp("cn_01_delay_perf", "电路/分组交换对比与四大时延精算", True),
        ],
    },
    {
        "id": "cn_02_physical",
        "subject": "CN",
        "chapter": "第二章 物理层",
        "title": "奈氏与香农定理、编码调制与信道复用",
        "wangdao_scope": "波特率与比特率、奈氏准则与香农定理联立取小、曼彻斯特/差分编码、FDM/TDM/CDMA 码片内积",
        "textbook_depth": "无噪受码间串扰限制 vs 有噪受信噪比限制的物理边界、正交码片内积分离多路信号",
        "concept_ref": "cn-02-physical-layer",
        "cross_links": ["cn_03_dll_arq"],
        "sub_points": [
            sp("cn_02_nyquist_shannon", "奈氏准则、香农定理与波特/比特率", True),
            sp("cn_02_coding_cdma", "曼彻斯特编码调制与 CDMA 码片计算", True),
        ],
    },
    {
        "id": "cn_03_dll_arq",
        "subject": "CN",
        "chapter": "第三章 数据链路层",
        "title": "组帧、CRC 检错与停等/GBN/SR 滑动窗口",
        "wangdao_scope": "透明传输填充、CRC 模 2 除与检错能力、停等/GBN/SR 窗口上限公式与信道利用率",
        "textbook_depth": "为何 GBN 限 Wt<=2^n-1 而 SR 限 Wt+Wr<=2^n（新旧帧序号混叠反例）",
        "concept_ref": "cn-03-dll-crc-arq",
        "cross_links": ["cn_05_tcp_congestion"],
        "sub_points": [
            sp("cn_03_frame_crc", "组帧透明传输与 CRC 模 2 除检错", True),
            sp("cn_03_arq_window", "停等/GBN/SR 序号空间、窗口上限与利用率", True),
        ],
    },
    {
        "id": "cn_03_mac_wifi",
        "subject": "CN",
        "chapter": "第三章 数据链路层",
        "title": "CSMA/CD、交换机/VLAN 与 802.11 CSMA/CA",
        "wangdao_scope": "CSMA/CD 争用期 2τ 与最小帧长、二进制指数退避、交换机自学习/冲突域广播域/VLAN、802.11 CSMA/CA 与四地址帧",
        "textbook_depth": "全双工交换机为何不再跑 CSMA/CD、含 Hub 时延最大跨距扣双程延迟、802.11 隐蔽站 CTS NAV 与地址 1/2/3 铁律",
        "concept_ref": "cn-04-mac-eth-wifi",
        "cross_links": ["cn_04_ipv4_cidr"],
        "sub_points": [
            sp("cn_03_csmacd", "CSMA/CD 争用期、最小帧长与指数退避", True),
            sp("cn_03_switch_vlan", "交换机自学习、冲突/广播域与 802.1Q VLAN", True),
            sp("cn_03_wifi_80211", "802.11 CSMA/CA、NAV 与四地址帧规则", True),
        ],
    },
    {
        "id": "cn_04_ipv4_cidr",
        "subject": "CN",
        "chapter": "第四章 网络层",
        "title": "IPv4 分片、CIDR 聚合、ARP/DHCP/NAT",
        "wangdao_scope": "IPv4 首部与 8B 对齐分片计算、CIDR 子网划分与最长前缀匹配、ARP/DHCP/ICMP/NAT 转换",
        "textbook_depth": "路由器转发时源/目的 IP 不变而源/目的 MAC 逐跳重写、NAT 改 IP+端口打破端到端透明性",
        "concept_ref": "cn-05-ipv4-cidr-nat",
        "cross_links": ["cn_04_routing", "cross_03_ds_os_cn"],
        "sub_points": [
            sp("cn_04_ipv4_frag", "IPv4 首部字段与 8B 对齐分片计算", True),
            sp("cn_04_cidr_match", "CIDR 子网划分、聚合与最长前缀匹配", True),
            sp("cn_04_arp_dhcp_nat", "ARP 跨网段解析、DHCP 与 NAT 转换", True),
        ],
    },
    {
        "id": "cn_04_routing",
        "subject": "CN",
        "chapter": "第四章 网络层",
        "title": "RIP/OSPF/BGP 路由协议、IPv6、多播与 SDN",
        "wangdao_scope": "RIP 距离向量与慢收敛、OSPF 链路状态与区域、BGP 路径向量、IPv6 首部、多播 MAC 映射、SDN 架构",
        "textbook_depth": "三种路由协议传输层封装差异（UDP520/IP直封/TCP179）、IPv4 多播 32:1 映射 MAC 丢弃高 5 位、SDN 控制与数据平面分离",
        "concept_ref": "cn-06-routing-ipv6-sdn",
        "cross_links": ["ds_06_graph_algo", "cross_03_ds_os_cn"],
        "sub_points": [
            sp("cn_04_rip_ospf_bgp", "RIP/OSPF/BGP 算法机理与协议封装对比", True),
            sp("cn_04_ipv6_multicast_sdn", "IPv6 过渡、多播 MAC 映射与 SDN 分离", True),
        ],
    },
    {
        "id": "cn_05_udp_tcp_hdr",
        "subject": "CN",
        "chapter": "第五章 传输层",
        "title": "复用分用、UDP 校验和与 TCP 首部",
        "wangdao_scope": "端口号与四元组套接字、UDP 伪首部反码求和、TCP 首部 seq/ack/标志位/窗口/MSS",
        "textbook_depth": "UDP 面向报文边界保留 vs TCP 面向字节流、大写 ACK 标志与小写确认号 ack 严格区分",
        "concept_ref": "cn-07-udp-tcp-header",
        "cross_links": ["cn_05_tcp_congestion"],
        "sub_points": [
            sp("cn_05_udp_mux", "传输层复用分用与 UDP 伪首部校验和", True),
            sp("cn_05_tcp_header", "TCP 首部关键字段、序号与累积确认语义", True),
        ],
    },
    {
        "id": "cn_05_tcp_congestion",
        "subject": "CN",
        "chapter": "第五章 传输层",
        "title": "TCP 滑动窗口流量控制与拥塞控制",
        "wangdao_scope": "min(rwnd,cwnd) 发送上限、在途字节扣除、持续计时器零窗口探测、慢开始/拥塞避免/快重传与快恢复",
        "textbook_depth": "超时与 3-ACK 拥塞严重度本质分化、谢希仁 Reno 口径 cwnd=ssthresh vs Tahoe 退回 1 辨析",
        "concept_ref": "cn-08-tcp-flow-congestion",
        "cross_links": ["cn_03_dll_arq", "cn_06_tcp_app"],
        "sub_points": [
            sp("cn_05_tcp_flow", "流量控制、零窗口探测与在途字节扣除", True),
            sp("cn_05_tcp_cong", "慢开始/拥塞避免/快重传快恢复曲线走查", True),
        ],
    },
    {
        "id": "cn_06_tcp_app",
        "subject": "CN",
        "chapter": "第五/六章 连接管理与应用层",
        "title": "TCP 连接管理与 DNS/FTP/邮件/HTTP",
        "wangdao_scope": "三次握手与四次挥手、TIME_WAIT 2MSL、DNS 递归/迭代查询、FTP 双连接、SMTP/POP3、HTTP 持久/非持久 RTT",
        "textbook_depth": "SYN/FIN 虽不载数据仍消耗 1 序号的协议动机、2MSL 防最后 ACK 丢失与旧重复报文滞留双理由",
        "concept_ref": "cn-09-tcp-conn-app",
        "cross_links": ["cn_05_tcp_congestion"],
        "sub_points": [
            sp("cn_06_tcp_handshake", "三次握手、四次挥手与 TIME_WAIT 2MSL", True),
            sp("cn_06_dns_ftp_mail", "DNS 层次查询、FTP 控制/数据连接与邮件", False),
            sp("cn_06_http_rtt", "HTTP 非持久/持久/流水线 RTT 计算", True),
        ],
    },
    # ===================== 跨科压轴桥梁 (CROSS) =====================
    {
        "id": "cross_01_vm_tlb_cache",
        "subject": "CROSS",
        "chapter": "跨科压轴桥梁",
        "title": "虚拟地址 → TLB → 页表/缺页 → Cache 联合访存",
        "wangdao_scope": "32 位虚实地址双尺切分、TLB/Page/Cache 8 种组合合法性、进程切换 TLB 与 PIPT Cache 一致性",
        "textbook_depth": "打通袁春风 7.6 硬件 MMU 与汤小丹 5.2 OS 缺页处理边界，掌握 VIPT 并行索引条件",
        "concept_ref": "cross-01-vm-tlb-cache",
        "cross_links": ["co_03_cache", "os_03_vm"],
        "sub_points": [
            sp("cross_01_dual_ruler", "虚址切 TLB 与实址切 Cache 端到端走查", True),
            sp("cross_01_8_combos", "TLB/Page/Cache 8 种命中组合与进程切换清理", True),
        ],
    },
    {
        "id": "cross_02_io_interrupt",
        "subject": "CROSS",
        "chapter": "跨科压轴桥梁",
        "title": "硬件中断/异常/DMA ↔ OS 陷入与驱动调度",
        "wangdao_scope": "硬件关中断保存 PC/PSW、DMA 完成外中断唤醒阻塞进程、系统调用全链路软硬件分工",
        "textbook_depth": "串联计组 I/O 接口控制器与 OS 阻塞队列/中断服务程序，彻底打破硬件与内核黑盒",
        "concept_ref": "cross-02-interrupt-dma-os-io",
        "cross_links": ["co_07_dma", "os_01_intro_syscall", "os_05_io_buffer"],
        "sub_points": [
            sp("cross_02_irq_os_flow", "硬件中断/DMA 外中断与 OS 进程阻塞唤醒链路", True),
        ],
    },
    {
        "id": "cross_03_ds_os_cn",
        "subject": "CROSS",
        "chapter": "跨科压轴桥梁",
        "title": "数据结构 ↔ OS 文件索引与计网路由/交换机",
        "wangdao_scope": "B+ 树高扇出与 inode 混合索引、Dijkstra 与 OSPF、生成树与 STP、二叉线索树与 CIDR",
        "textbook_depth": "把数据结构抽象复杂度还原到真实 OS 磁盘 I/O 与计网路由器查表工程场景",
        "concept_ref": "cross-03-ds-to-os-cn",
        "cross_links": ["ds_07_rbt_btree_hash", "os_04_file_alloc", "cn_04_routing"],
        "sub_points": [
            sp("cross_03_ds_sys_map", "B+树/Dijkstra/STP/Trie 在 OS 与计网中的落地", True),
        ],
    },
    {
        "id": "cross_04_c_hardware",
        "subject": "CROSS",
        "chapter": "跨科压轴桥梁",
        "title": "一段 C 代码在汇编、流水线、Cache 与虚存全景",
        "wangdao_scope": "二维数组按行/列遍历打通数据对齐、汇编循环、流水线冒险、Cache 命中率与缺页率",
        "textbook_depth": "对应近五年 408 第 43/44 题最核心的“软硬贯通看代码性能”压轴思维模型",
        "concept_ref": "cross-04-c-code-to-hardware",
        "cross_links": ["ds_03_stack_queue", "co_03_cache", "co_05_pipeline", "os_03_vm"],
        "sub_points": [
            sp("cross_04_array_e2e", "C 二维数组遍历贯穿汇编、流水线、Cache 与虚存", True),
        ],
    },
]

# Fine-grained cross-subject & structural galaxy edges (between sub_point_ids)
CROSS_EDGES = [
    {"from": "co_03_cache_map", "to": "os_03_vm_tlb", "label": "虚拟地址经 TLB/页表译码后查物理 Cache", "cross_subject": True},
    {"from": "co_03_cache_map", "to": "cross_01_dual_ruler", "label": "物理地址切分进入跨科联合访存", "cross_subject": True},
    {"from": "os_03_vm_tlb", "to": "cross_01_dual_ruler", "label": "VPN/VPO 经 TLB 与页表译码", "cross_subject": True},
    {"from": "co_03_cache_write", "to": "cross_01_8_combos", "label": "页面换出前同步清理 TLB 与脏 Cache 行", "cross_subject": True},
    {"from": "os_03_vm_replace", "to": "cross_01_8_combos", "label": "缺页置换与硬件缓存一致性约束", "cross_subject": True},
    {"from": "co_03_cache_array_hit", "to": "cross_04_array_e2e", "label": "C 二维数组步长决定 Cache 空间局部性", "cross_subject": True},
    {"from": "ds_03_matrix_compress", "to": "cross_04_array_e2e", "label": "行/列优先存储布局与硬件访存步长", "cross_subject": True},
    {"from": "co_05_pipe_data_hazard", "to": "cross_04_array_e2e", "label": "循环汇编触发 Load-Use 数据与控制冒险", "cross_subject": True},
    {"from": "co_05_exception_hw", "to": "os_01_syscall_trap", "label": "硬件关中断与保存现场支撑 OS 陷入内核", "cross_subject": True},
    {"from": "co_07_dma_mech", "to": "cross_02_irq_os_flow", "label": "DMA 块传输结束发外中断唤醒阻塞进程", "cross_subject": True},
    {"from": "os_05_io_buf_calc", "to": "cross_02_irq_os_flow", "label": "OS 缓冲与驱动协同 DMA 硬件接口", "cross_subject": True},
    {"from": "ds_07_btree_bplus", "to": "os_04_mixed_index", "label": "多路高扇出削减外存磁盘 I/O 同源思想", "cross_subject": True},
    {"from": "ds_07_btree_bplus", "to": "cross_03_ds_sys_map", "label": "B+ 树外存索引跨科映射", "cross_subject": True},
    {"from": "ds_06_shortest_path", "to": "cn_04_rip_ospf_bgp", "label": "Dijkstra 最短路驱动 OSPF 链路状态路由", "cross_subject": True},
    {"from": "ds_06_mst", "to": "cn_03_switch_vlan", "label": "生成树消除以太网交换机广播环路 (STP)", "cross_subject": True},
    {"from": "ds_08_ext_io", "to": "os_05_disk_time", "label": "外部排序削减归并趟数直击磁盘寻道瓶颈", "cross_subject": True},
    {"from": "ds_03_stack_catalan", "to": "co_04_c_asm_stack", "label": "逻辑栈结构在硬件落为函数调用栈帧", "cross_subject": True},
    {"from": "cn_03_arq_window", "to": "cn_05_tcp_flow", "label": "链路层按帧滑动窗口 vs TCP 按字节动态窗口", "cross_subject": False},
    {"from": "co_03_sram_dram", "to": "co_03_cache_map", "label": "SRAM 造 Cache 与 DRAM 主存块传输底座", "cross_subject": False},
    {"from": "co_03_mem_expand", "to": "co_03_cache_size", "label": "主存物理地址空间与低位交叉块填充带宽", "cross_subject": False},
    {"from": "co_03_ssd_ftl", "to": "os_05_disk_time", "label": "SSD FTL 异地写 vs 机械磁盘寻道调度", "cross_subject": True},
    {"from": "co_05_smt_smp", "to": "os_02_thread_model", "label": "多核硬件多线程 SMT 与 OS 内核线程调度", "cross_subject": True},
]


def main() -> int:
    manifest = json.loads(CONCEPTS_MANIFEST.read_text(encoding="utf-8"))
    valid_concepts = {item["id"] for item in manifest["concepts"]}

    seen_chapters = set()
    seen_sps = set()
    errors = []

    for ch in CHAPTERS:
        cid = ch["id"]
        if cid in seen_chapters:
            errors.append(f"Duplicate chapter id: {cid}")
        seen_chapters.add(cid)
        if ch["concept_ref"] not in valid_concepts:
            errors.append(f"Missing concept_ref {ch['concept_ref']} in {cid}")
        for item in ch["sub_points"]:
            sid = item["id"]
            if sid in seen_sps:
                errors.append(f"Duplicate sub_point id: {sid}")
            seen_sps.add(sid)

    for edge in CROSS_EDGES:
        if edge["from"] not in seen_sps:
            errors.append(f"Edge source not found: {edge['from']}")
        if edge["to"] not in seen_sps:
            errors.append(f"Edge target not found: {edge['to']}")

    if errors:
        print("VALIDATION ERRORS:", errors, file=sys.stderr)
        return 1

    payload = {
        "schema_version": "1.0.0",
        "subjects": [
            {"id": "DS", "name": "数据结构", "color": "#38bdf8"},
            {"id": "CO", "name": "计算机组成原理", "color": "#a78bfa"},
            {"id": "OS", "name": "操作系统", "color": "#fb923c"},
            {"id": "CN", "name": "计算机网络", "color": "#2dd4bf"},
            {"id": "CROSS", "name": "跨科压轴桥梁", "color": "#f472b6"},
        ],
        "stats": {
            "chapters": len(CHAPTERS),
            "sub_points": len(seen_sps),
            "cross_edges": len(CROSS_EDGES),
        },
        "chapters": CHAPTERS,
        "cross_edges": CROSS_EDGES,
    }
    with OUT_SYLLABUS.open("w", encoding="utf-8", newline="\n") as fh:
        fh.write(json.dumps(payload, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps(payload["stats"], ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
