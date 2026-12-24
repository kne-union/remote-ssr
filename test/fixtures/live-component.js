// 手写一份 LiveComponent 格式的组件定义（与 LiveComponentEditor 输出结构一致）：
// { content: JSX 源码, props: 参数定义, scope: 远程模块映射 }
// 由 components-thirdparty:LiveComponentView 解码（plantuml-encoder）+ Babel 编译后渲染。
const definition = {
  content: `<Antd.Card title={props.title}>
  <Antd.Space orientation="vertical" size="middle" style={{ width: '100%' }}>
    <Antd.Alert
      type="success"
      showIcon
      title={props.message}
      description={props.description}
    />
    <Antd.Row gutter={16}>
      <Antd.Col span={12}>
        <Antd.Statistic title="候选人数" value={props.candidateCount} suffix="人" />
      </Antd.Col>
      <Antd.Col span={12}>
        <Antd.Statistic title="通过率" value={props.passRate} suffix="%" />
      </Antd.Col>
    </Antd.Row>
    <Antd.Table
      rowKey="key"
      size="small"
      pagination={false}
      dataSource={props.rows}
      columns={[
        { title: '环节', dataIndex: 'stage' },
        { title: '结果', dataIndex: 'result' }
      ]}
    />
  </Antd.Space>
</Antd.Card>`,
  props: {
    title: { type: 'string', defaultValue: '招聘进展汇总' },
    message: { type: 'string', defaultValue: 'LiveComponent 格式组件已在纯 Node 环境渲染' },
    description: { type: 'string', defaultValue: '无需浏览器进程，输出静态 HTML 与 CSS' },
    candidateCount: { type: 'number', defaultValue: '128' },
    passRate: { type: 'number', defaultValue: '76.5' },
    rows: {
      type: 'array',
      defaultValue: JSON.stringify([
        { key: '1', stage: '简历筛选', result: '通过' },
        { key: '2', stage: '技术面试', result: '通过' },
        { key: '3', stage: '综合面试', result: '待安排' }
      ])
    }
  },
  scope: {}
};

// 带 scope 的 LiveComponent：JSX 中直接使用远程模块 components-core:Content
const scopedDefinition = {
  content: `<Antd.Space orientation="vertical" size="middle" style={{ width: '100%' }}>
  <Antd.Alert type="info" showIcon title={props.headline} />
  <Content list={[{ label: '远程模块', content: 'components-core:Content 由 scope 注入' }]} />
</Antd.Space>`,
  props: {
    headline: { type: 'string', defaultValue: 'LiveComponent scope 远程模块渲染验证' }
  },
  scope: {
    Content: 'components-core:Content'
  }
};

// 同时使用 components-core:TablePage（含搜索/筛选/分页/Tabs）与 components-core:FormInfo 的 LiveComponent 组件
const tablePageFormInfoDefinition = {
  content: `<Antd.Space orientation="vertical" size="large" style={{ width: '100%' }}>
  <FormInfo.Form data={{ name: '张伟', department: '技术研发部' }}>
    <FormInfo
      title={props.formTitle}
      column={2}
      list={[
        <FormInfo.fields.Input name="name" label="姓名" />,
        <FormInfo.fields.Select
          name="department"
          label="部门"
          options={[
            { label: '技术研发部', value: '技术研发部' },
            { label: '产品设计部', value: '产品设计部' }
          ]}
        />
      ]}
    />
  </FormInfo.Form>
  <TablePage
    name="employee-list"
    renderType="TableView"
    search={{ name: 'keyword', label: '关键词', placeholder: '搜索姓名/岗位' }}
    filter={{
      displayLine: 2,
      list: [
        {
          type: ReactFilter.fields.SuperSelectFilterItem,
          props: {
            name: 'department',
            label: '部门',
            single: true,
            options: [
              { label: '技术研发部', value: '技术研发部' },
              { label: '产品设计部', value: '产品设计部' },
              { label: '市场营销部', value: '市场营销部' }
            ]
          }
        },
        {
          type: ReactFilter.fields.SuperSelectFilterItem,
          props: {
            name: 'status',
            label: '状态',
            single: true,
            options: [
              { label: '在职', value: '在职' },
              { label: '试用期', value: '试用期' },
              { label: '离职', value: '离职' }
            ]
          }
        },
        {
          type: ReactFilter.fields.SuperSelectFilterItem,
          props: {
            name: 'education',
            label: '学历',
            single: true,
            options: [
              { label: '本科', value: '本科' },
              { label: '硕士', value: '硕士' },
              { label: '博士', value: '博士' }
            ]
          }
        }
      ]
    }}
    tab={{
      name: 'position',
      label: '岗位',
      list: [
        { label: '工程师', value: '工程师' },
        { label: '高级工程师', value: '高级工程师' },
        { label: '经理', value: '经理' }
      ]
    }}
    tabProps={{
      tabBarExtraContent: <Antd.Button type="link" size="small">新增岗位</Antd.Button>
    }}
    pagination={{
      open: true,
      pageSize: 5,
      showSizeChanger: true,
      showQuickJumper: true,
      pageSizeOptions: ['5', '10', '20'],
      showTotal: total => '共 ' + total + ' 条'
    }}
    loader={({ data }) => {
      const params = data || {};
      const keyword = String(params.keyword || '').trim().toLowerCase();
      const getCode = raw => {
        const v = Array.isArray(raw) ? raw[0] : raw;
        return v && typeof v === 'object' ? v.value : v;
      };
      const department = getCode(params.department);
      const status = getCode(params.status);
      const education = getCode(params.education);
      const position = getCode(params.position);
      const currentPage = Number(params.currentPage) || 1;
      const perPage = Number(params.perPage) || 5;
      const filtered = props.rows.filter(item => {
        if (keyword && !item.name.toLowerCase().includes(keyword) && !item.position.toLowerCase().includes(keyword)) return false;
        if (department && item.department !== department) return false;
        if (status && item.status !== status) return false;
        if (education && item.education !== education) return false;
        if (position && item.position !== position) return false;
        return true;
      });
      const start = (currentPage - 1) * perPage;
      return Promise.resolve({
        pageData: filtered.slice(start, start + perPage),
        totalCount: filtered.length
      });
    }}
    columns={[
      { name: 'name', title: '姓名' },
      { name: 'department', title: '部门' },
      { name: 'position', title: '岗位' },
      { name: 'status', title: '状态' },
      { name: 'education', title: '学历' }
    ]}
  />
</Antd.Space>`,
  props: {
    formTitle: { type: 'string', defaultValue: '员工信息' },
    rows: {
      type: 'array',
      defaultValue: JSON.stringify([
        { name: '张伟', department: '技术研发部', position: '高级工程师', status: '在职', education: '本科' },
        { name: '李敏', department: '产品设计部', position: '经理', status: '在职', education: '硕士' },
        { name: '王强', department: '技术研发部', position: '经理', status: '在职', education: '硕士' },
        { name: '刘洋', department: '市场营销部', position: '工程师', status: '试用期', education: '本科' },
        { name: '陈静', department: '产品设计部', position: '高级工程师', status: '在职', education: '博士' },
        { name: '赵磊', department: '技术研发部', position: '工程师', status: '在职', education: '本科' },
        { name: '孙婷', department: '市场营销部', position: '经理', status: '离职', education: '本科' },
        { name: '周杰', department: '技术研发部', position: '高级工程师', status: '在职', education: '硕士' },
        { name: '吴娜', department: '产品设计部', position: '工程师', status: '试用期', education: '本科' },
        { name: '郑丽', department: '市场营销部', position: '工程师', status: '在职', education: '硕士' },
        { name: '钱勇', department: '技术研发部', position: '经理', status: '在职', education: '博士' },
        { name: '冯娟', department: '产品设计部', position: '高级工程师', status: '离职', education: '本科' },
        { name: '蒋涛', department: '市场营销部', position: '工程师', status: '在职', education: '本科' },
        { name: '沈琳', department: '技术研发部', position: '工程师', status: '试用期', education: '硕士' },
        { name: '韩鹏', department: '产品设计部', position: '经理', status: '在职', education: '硕士' },
        { name: '杨雪', department: '市场营销部', position: '高级工程师', status: '在职', education: '博士' },
        { name: '朱斌', department: '技术研发部', position: '工程师', status: '在职', education: '本科' },
        { name: '秦悦', department: '产品设计部', position: '工程师', status: '试用期', education: '本科' }
      ])
    }
  },
  scope: {
    TablePage: 'components-core:TablePage',
    FormInfo: 'components-core:FormInfo',
    ReactFilter: 'components-core:Filter'
  }
};

module.exports = { definition, scopedDefinition, tablePageFormInfoDefinition };
